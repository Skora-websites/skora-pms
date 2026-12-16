import "dotenv/config"; // FIRST: lib/db throws without DATABASE_URL — same order every DB-touching suite uses.
import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

/**
 * The request-layer authorization wrapper (specs/authz-enforcement-coverage;
 * change task 1.1): the floor decision, the malformed-id not-found-equivalent,
 * and the denial envelope the migrated routes return.
 *
 * HOW THE WRAPPER LOADS: `lib/authz/http` reaches `getBusinessScope`, which
 * imports `redirect` from `next/navigation` — unimportable under the runner's
 * react-server condition (it pulls Next's client React and dies). The same
 * `module.registerHooks` resolve hook other suites use redirects the
 * specifier to tests/helpers/next-stubs.ts, and the wrapper is imported
 * DYNAMICALLY after the hook registers (a static import would hoist above it).
 *
 * The DB-backed paths (caller build, object resolution) are exercised by the
 * negative authorization suite against migrated routes — this file pins the
 * pure decision + envelope behavior every migrated route depends on.
 */

type ResolveResult = { url: string; shortCircuit?: boolean };

type ModuleWithHooks = {
  registerHooks: (hooks: {
    resolve: (
      specifier: string,
      context: unknown,
      nextResolve: (specifier: string, context: unknown) => ResolveResult
    ) => ResolveResult;
  }) => void;
};

const moduleWithHooks = nodeModule as unknown as ModuleWithHooks;

const SPECIFIER_STUBS: Record<string, string> = {
  "next/navigation": "../../../tests/helpers/next-stubs.ts",
};

const STUB_URLS = Object.values(SPECIFIER_STUBS).map(
  (relative) => new URL(relative, import.meta.url).href
);

moduleWithHooks.registerHooks({
  resolve(specifier, context, nextResolve) {
    // Only the stubbed specifier short-circuits (its target is plain TS the
    // native loader can strip). Everything else falls through WITHOUT
    // shortCircuit so tsx's own loader handles the load — short-circuiting
    // here would force Node's strip-only TypeScript mode on files using
    // parameter properties (lib/api/http.ts), which cannot parse.
    if (specifier in SPECIFIER_STUBS) {
      return { url: STUB_URLS[Object.keys(SPECIFIER_STUBS).indexOf(specifier)], shortCircuit: true };
    }
    return nextResolve(specifier, context);
  },
});

type HttpModule = typeof import("../../authz/http");
type AuthorizeModule = typeof import("../../authz/authorize");

let cachedHttp: HttpModule | undefined;
let cachedAuthorize: AuthorizeModule | undefined;

async function mod(): Promise<HttpModule> {
  cachedHttp ??= await import("../../authz/http");
  return cachedHttp;
}

type AuthzVerdict = Awaited<ReturnType<HttpModule["authorizeFloor"]>>;

async function authorize(): Promise<AuthorizeModule> {
  cachedAuthorize ??= await import("../../authz/authorize");
  return cachedAuthorize;
}

test("malformed and non-positive ids answer the not-found-equivalent before any lookup", async () => {
  const { authorizeObject } = await mod();
  for (const id of ["abc", "0", "-3", "", null, undefined]) {
    const v = await authorizeObject(
      { id: 1, role: "doctor" } as never,
      "appointments",
      "read",
      "appointment",
      id as string | number | null | undefined
    );
    assert.equal(v.ok, false, `id=${String(id)}`);
    if (!v.ok) assert.equal(v.code, "AUTHZ_SCOPE_DENIED");
  }
});

test("decideFloor refuses an area the role holds no cell for, at 403", async () => {
  const { decideFloor } = await authorize();
  const { matrixGrant } = await import("../../authz/matrix");
  // A receptionist holds no prescriptions cell at all — the floor denies.
  const d = decideFloor(
    {
      userId: 1,
      role: "receptionist",
      grantedModules: new Set<string>(),
      practiceDoctorIds: null,
      businessScope: null,
      caregiverGrants: new Map(),
    },
    { area: "prescriptions", operation: "create" }
  );
  assert.equal(d.allowed, false);
  if (!d.allowed) {
    assert.equal(d.status, 403);
    assert.equal(d.code, "AUTHZ_ROLE_DENIED");
  }
  void matrixGrant;
});

test("decideFloor admits a role whose matrix cell grants the operation", async () => {
  const { decideFloor } = await authorize();
  const d = decideFloor(
    {
      userId: 1,
      role: "doctor",
      grantedModules: new Set(["billing"]),
      practiceDoctorIds: null,
      businessScope: null,
      caregiverGrants: new Map(),
    },
    { area: "billing", operation: "create" }
  );
  assert.equal(d.allowed, true);
});

test("denialResponse carries the machine-readable code in the kernel envelope", async () => {
  const { denialResponse } = await mod();
  const res = denialResponse({
    ok: false,
    status: 404,
    code: "AUTHZ_SCOPE_DENIED",
    reason: "Not found.",
  });
  assert.equal(res.status, 404);
  const body = (await res.json()) as { code?: string; error?: string };
  assert.equal(body.code, "AUTHZ_SCOPE_DENIED");
  assert.equal(body.error, "Not found.");
});

test("verdictResponse returns null for an allow and a Response for a deny", async () => {
  const { verdictResponse } = await mod();
  const allow: Extract<AuthzVerdict, { ok: true }> = {
    ok: true,
    caller: {
      userId: 1,
      role: "patient",
      grantedModules: new Set<string>(),
      practiceDoctorIds: null,
      businessScope: null,
      caregiverGrants: new Map(),
    },
  };
  assert.equal(verdictResponse(allow), null);
  const res = verdictResponse({
    ok: false,
    status: 403,
    code: "AUTHZ_ROLE_DENIED",
    reason: "denied",
  });
  assert.ok(res instanceof Response);
  assert.equal(res.status, 403);
});
