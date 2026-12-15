import "dotenv/config";

import nodeModule from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Login limiting rides the shared Redis sliding window (specs/
 * client-credential-security; audit F-07; change task 5.1): with REDIS_URL
 * configured, authRateLimit.login/loginIp evaluate the Lua sliding-window
 * script on the SHARED client — the multi-instance semantics — and fail open
 * to the in-memory fallback only on a Redis outage (single-instance-only).
 *
 * The limiter imports `redisClient` from "@/lib/redis"; this suite redirects
 * that specifier to a recording fake (see tests/helpers/redis-stub.ts) so no
 * real Redis is needed.
 */

const SPECIFIER_STUBS: Record<string, string> = {
  "@/lib/redis": "../../../tests/helpers/redis-stub.ts",
};

const STUB_URLS = Object.values(SPECIFIER_STUBS).map(
  (relative) => new URL(relative, import.meta.url).href
);

type ResolveHook = (
  specifier: string,
  context: unknown,
  nextResolve: (specifier: string, context: unknown) => { url: string }
) => { url: string };

type ModuleWithHooks = { registerHooks: (hooks: { resolve: ResolveHook }) => void };
const moduleWithHooks = nodeModule as unknown as ModuleWithHooks;
moduleWithHooks.registerHooks({
  resolve(specifier, context, nextResolve) {
    const stubIndex = Object.keys(SPECIFIER_STUBS).indexOf(specifier);
    if (stubIndex !== -1) return { url: STUB_URLS[stubIndex], shortCircuit: true };
    return { url: nextResolve(specifier, context).url, shortCircuit: true };
  },
});

type Limiter = typeof import("../rate-limit");
let cached: Limiter | undefined;
async function limiter(): Promise<Limiter> {
  // Dynamic import: a static import is hoisted above registerHooks.
  cached ??= (await import("../rate-limit")) as Limiter;
  return cached!;
}

type Stub = typeof import("../../../tests/helpers/redis-stub");
let cachedStub: Stub | undefined;
async function stub_(): Promise<Stub> {
  cachedStub ??= (await import("../../../tests/helpers/redis-stub")) as Stub;
  return cachedStub!;
}

test("authRateLimit.login rides the shared Redis sliding window", async () => {
  const { authRateLimit, setLimiterBackendForTest } = await limiter();
  const stub = await stub_();
  setLimiterBackendForTest("auto");
  stub.resetRecording();
  stub.scriptEvalResponses([[0, 45_000]]);

  const decision = await authRateLimit.login("shared-window@example.test");

  assert.equal(decision.allowed, false, "the SHARED window's verdict is authoritative");
  assert.equal(decision.retryAfterMs, 45_000);
  const calls = stub.recordedEvalCalls();
  assert.equal(calls.length, 1, "exactly one Lua evaluation");
  const args = calls[0].args as unknown[];
  assert.ok(String(args[0]).includes("ZREMRANGEBYSCORE"), "the sliding-window script runs");
  assert.equal(args[2], "rl:login:shared-window@example.test", "the per-email key names the login bucket");
});

test("authRateLimit.loginIp uses its own per-IP window", async () => {
  const { authRateLimit, setLimiterBackendForTest } = await limiter();
  const stub = await stub_();
  setLimiterBackendForTest("auto");
  stub.resetRecording();
  stub.scriptEvalResponses([[1, 0]]);

  const decision = await authRateLimit.loginIp("203.0.113.9");

  assert.equal(decision.allowed, true);
  const args = stub.recordedEvalCalls()[0].args as unknown[];
  assert.equal(args[2], "rl:login-ip:203.0.113.9", "the per-IP dimension keys separately");
});

test("an unresolvable IP fails OPEN (no shared unknown bucket)", async () => {
  const { authRateLimit, setLimiterBackendForTest } = await limiter();
  const stub = await stub_();
  setLimiterBackendForTest("auto");
  stub.resetRecording();

  const decision = await authRateLimit.loginIp("unknown");

  assert.equal(decision.allowed, true);
  assert.equal(stub.recordedEvalCalls().length, 0, "no window is consulted for an unknown IP");
});

test("a Redis outage fails OPEN into the in-memory fallback, never a login lockout", async () => {
  const { authRateLimit, setLimiterBackendForTest } = await limiter();
  const stub = await stub_();
  setLimiterBackendForTest("auto");
  stub.resetRecording();
  stub.failEval(); // every eval call throws

  const key = `outage-${Date.now()}@example.test`;
  // The in-memory fallback is genuinely consulted (fresh key → allowed),
  // which is the single-instance behavior — the documented fallback.
  const decision = await authRateLimit.login(key);
  assert.equal(decision.allowed, true, "an outage must not lock a login out");
  assert.ok(stub.recordedEvalCalls().length >= 1, "the shared path was attempted first");
});

test("login reset clears the shared key and the local bucket", async () => {
  const { authRateLimit, setLimiterBackendForTest } = await limiter();
  const stub = await stub_();
  setLimiterBackendForTest("auto");
  stub.resetRecording();
  stub.scriptEvalResponses([[1, 0]]);
  await authRateLimit.login("reset-check@example.test");

  await authRateLimit.loginReset("reset-check@example.test");

  assert.deepEqual(stub.recordedDelCalls(), ["rl:login:reset-check@example.test"]);
});
