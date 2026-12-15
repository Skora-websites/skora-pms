import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { sessionCookieOptions, SESSION_MAX_AGE } from "../../auth/session";
import { checkSameOrigin, rejectForeignOrigin } from "../../security/csrf";

/**
 * Cookie + CSRF contract pin (specs/client-credential-security; audit; change
 * task 5.2): the session cookie's attributes come from ONE source
 * (sessionCookieOptions) and every state-changing mobile route consults the
 * foreign-origin guard. Breaking an attribute or dropping a guard fails
 * here before it ships.
 */

const here = dirname(fileURLToPath(import.meta.url));

test("the session cookie contract: httpOnly, Secure-in-production, SameSite=Lax, root path, session-bound maxAge", () => {
  const opts = sessionCookieOptions();
  assert.equal(opts.httpOnly, true, "the cookie must never be readable from JS");
  assert.equal(opts.sameSite, "lax");
  assert.equal(opts.path, "/");
  assert.equal(opts.maxAge, SESSION_MAX_AGE, "cookie lifetime = session lifetime");
  // secure follows the environment: on in production, off in development
  // (HTTP dev servers cannot set Secure cookies — the server would refuse them).
  const isProd = process.env.NODE_ENV === "production";
  assert.equal(opts.secure, isProd);
});

test("every cookie-setting path uses the shared options — no divergent rotation", () => {
  const source = readFileSync(join(here, "..", "session.ts"), "utf8");
  const setters = source.match(/cookieStore\.set\(SESSION_COOKIE,[^;]*\);/g) ?? [];
  assert.ok(setters.length >= 3, "login, rotation and reissue all set the cookie");
  for (const s of setters) {
    assert.ok(
      s.includes("sessionCookieOptions()"),
      `every set must use sessionCookieOptions(): ${s.slice(0, 80)}`
    );
  }
  // The ONLY sameSite occurrence is inside sessionCookieOptions itself —
  // any second, hand-rolled block would diverge from the contract.
  assert.equal((source.match(/sameSite:/g) ?? []).length, 1, "no hand-rolled attribute block may survive");
});

test("a foreign-origin POST to a state-changing mobile route is refused", async () => {
  const foreign = new Headers({ origin: "https://evil.example" });
  assert.equal(
    checkSameOrigin(new Request("https://app.test/api/mobile/session/reauth", { method: "POST", headers: foreign })).ok,
    false,
    "a foreign origin is refused"
  );
  const req = new Request("https://app.test/api/mobile/session/reauth", {
    method: "POST",
    headers: foreign,
  });
  assert.notEqual(rejectForeignOrigin(req), null, "the CSRF guard refuses the foreign origin");

  // Same-origin (the configured APP_URL) and Origin-less (native) requests pass.
  const appHost = new URL(process.env.APP_URL ?? "http://localhost:3000").host;
  const same = new Headers({ origin: `https://${appHost}`.replace("https://http", "http") });
  assert.equal(
    checkSameOrigin(new Request(`${process.env.APP_URL ?? "http://localhost:3000"}/api/mobile/session/reauth`, { method: "POST", headers: same })).ok,
    true,
    "the configured app origin is allowed"
  );
  assert.equal(
    checkSameOrigin(new Request("https://app.test/api/mobile/devices/register", { method: "POST" })).ok,
    true,
    "native clients send no Origin and are allowed"
  );
});

test("the state-changing mobile routes actually consult the CSRF guard", () => {
  const appRoot = join(here, "..", "..", "..", "app", "api", "mobile");
  const pinned: Array<[string, string]> = [
    ["reauth route", join(appRoot, "session", "reauth", "route.ts")],
    ["device registration route", join(appRoot, "devices", "register", "route.ts")],
    ["session revoke route", join(appRoot, "session", "sessions", "[jti]", "route.ts")],
  ];
  for (const [label, file] of pinned) {
    const source = readFileSync(file, "utf8");
    assert.ok(source.includes("csrfGuard"), `${label} must call csrfGuard`);
  }
});
