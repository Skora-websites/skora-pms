import "dotenv/config";

import * as nodeModule from "node:module";

/**
 * The negative-authorization harness (specs/authz-core + specs/
 * authz-enforcement-coverage; change task 3.1): builds REAL, DB-backed caller
 * contexts for every role — server-resolved scopes included — so the decision
 * function's denials can be asserted end-to-end without driving HTTP route
 * modules (which cannot load under this runner; see app/api/__tests__/
 * shule-doctors.test.ts for the documented constraint).
 *
 * HOW IT LOADS: the scope resolvers import `redirect` from next/navigation,
 * unimportable under the runner's react-server condition. The registerHooks
 * resolve hook (the pattern lib/auth/__tests__/business-scope.test.ts
 * established) redirects that specifier to tests/helpers/next-stubs.ts, and
 * every module reached through it is imported DYNAMICALLY below — after the
 * hook registers.
 *
 * Only the session READER would need stubbing; scope resolution here goes
 * through the id-taking resolvers directly (getPracticeDoctorIds,
 * resolveOwnerScope, resolveManagerScope, resolveSuperAdminScope), so no
 * `next/headers` is ever touched and authorization itself stays real.
 */

type ResolveResult = { url: string; shortCircuit?: boolean };

const moduleWithHooks = nodeModule as unknown as {
  registerHooks: (hooks: {
    resolve: (
      specifier: string,
      context: unknown,
      nextResolve: (specifier: string, context: unknown) => ResolveResult
    ) => ResolveResult;
  }) => void;
};

const STUBS: Record<string, string> = {
  "next/navigation": "../../tests/helpers/next-stubs.ts",
};

const STUB_URLS = Object.values(STUBS).map((rel) => new URL(rel, import.meta.url).href);

moduleWithHooks.registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier in STUBS) {
      return { url: STUB_URLS[Object.keys(STUBS).indexOf(specifier)], shortCircuit: true };
    }
    // Fall through WITHOUT shortCircuit so tsx's loader keeps handling loads.
    return nextResolve(specifier, context);
  },
});

type ScopeModule = typeof import("@/lib/auth/scope");
type ClinicModule = typeof import("@/lib/queries/clinic");
type AuthorizeModule = typeof import("@/lib/authz/authorize");
type AuthzCaller = import("@/lib/authz/authorize").AuthzCaller;

let cachedScope: ScopeModule | undefined;
let cachedClinic: ClinicModule | undefined;
let cachedAuthorize: AuthorizeModule | undefined;

async function scope(): Promise<ScopeModule> {
  cachedScope ??= await import("@/lib/auth/scope");
  return cachedScope;
}

async function clinic(): Promise<ClinicModule> {
  cachedClinic ??= await import("@/lib/queries/clinic");
  return cachedClinic;
}

async function authorize(): Promise<AuthorizeModule> {
  cachedAuthorize ??= await import("@/lib/authz/authorize");
  return cachedAuthorize;
}

export async function callerForRole(userId: number, role: string): Promise<AuthzCaller> {
  const { resolveManagerScope, resolveOwnerScope, resolveSuperAdminScope } = await scope();
  const { getPracticeDoctorIds } = await clinic();
  const { buildCaller } = await authorize();

  let practiceDoctorIds: number[] | null = null;
  let businessScope: Awaited<ReturnType<typeof resolveOwnerScope>> | null = null;

  if (role === "doctor" || role === "receptionist") {
    practiceDoctorIds = await getPracticeDoctorIds(userId);
  } else if (role === "admin") {
    businessScope = await resolveOwnerScope(userId);
  } else if (role === "manager") {
    businessScope = await resolveManagerScope(userId);
  } else if (role === "super_admin") {
    businessScope = await resolveSuperAdminScope();
  }

  return buildCaller({ userId, role, practiceDoctorIds, businessScope });
}
