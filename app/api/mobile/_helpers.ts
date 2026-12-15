import "server-only";

import { NextResponse } from "next/server";
import {
  ApiError,
  REQUEST_ID_HEADER,
  apiOkResponse,
  errorBody,
  requestIdFor,
  withApi,
} from "@/lib/api/http";
import { codeForStatus } from "@/lib/api/error-codes";
import { hasAdminModuleAccess } from "@/lib/auth/permissions";
import {
  requireApiDoctorOnly,
  requireApiPermission,
  requireApiRole,
} from "@/lib/auth/guard";
import { getBusinessScope } from "@/lib/auth/scope";
import type { BusinessScope } from "@/lib/auth/scope";
import { getUserPermissions, resolvePracticeDoctorId } from "@/lib/auth/user";
import type { CurrentUser } from "@/lib/auth/user";
import { rejectForeignOrigin } from "@/lib/security/csrf";
import { authRateLimit } from "@/lib/security/rate-limit";
import { listDoctorIdsFor } from "@/lib/queries/clinic";
import { isPracticeAccessExpired } from "@/lib/queries/packages";
import { isTrialExpired } from "@/lib/auth/trial";

/**
 * Shared plumbing for the `/api/mobile/**` namespace.
 *
 * The namespace is ADDITIVE: it never changes a business rule, a guard or a
 * payload. Every function here delegates to an existing helper in
 * `lib/auth/*` or `lib/queries/*` — there is no second implementation of
 * authorization, scoping or pagination in this file.
 *
 * Envelope: success is `200 { "data": … }`, failure is
 * `{ "error": "<message>" }` with a meaningful status — the contract's
 * single shape for every new route.
 */

/** `200 { "data": … }` — the success shape for every new read route. */
export function apiOk(data: unknown, init?: { status?: number }) {
  return NextResponse.json({ data }, { status: init?.status ?? 200 });
}

/**
 * `{ "error": "<message>" }` with a meaningful status.
 *
 * Delegates the body to the HTTP kernel (specs/api-platform): the response
 * now also carries the stable machine-readable `code` for that status class.
 * When the caller passes the `Request`, the correlation id is resolved and
 * echoed on the response header as well; legacy two-arg call sites keep the
 * exact body they always returned apart from the additive `code` field.
 */
export function apiError(message: string, status: number, request?: Request) {
  const code = codeForStatus(status);
  if (request) {
    const requestId = requestIdFor(request);
    return NextResponse.json(errorBody(message, code, requestId), {
      status,
      headers: { [REQUEST_ID_HEADER]: requestId },
    });
  }
  return NextResponse.json({ error: message, code }, { status });
}

// The kernel is the one envelope/error mechanism; migrated routes import
// `withApi`/`ApiError` straight from `lib/api` — re-exported here so the
// namespace's existing import path keeps working for every route.
export { withApi, ApiError, apiOkResponse, requestIdFor };

/**
 * CSRF guard for every state-changing route in this namespace (audit V4).
 *
 * Server Actions carry Next's own origin check, but these are plain endpoints
 * authenticated by the session cookie, and `sameSite: "lax"` does not block
 * same-site requests. A 403 in the JSON envelope is returned when the request
 * arrived from a foreign Origin; a request with no Origin header (the native
 * app's own fetches, which cannot be CSRF'd) passes untouched.
 *
 * Called immediately after the body is read, so it sits alongside the role
 * guard rather than before it — an unauthenticated caller still gets its 401
 * rather than a 403 that would reveal the endpoint exists.
 */
export function csrfGuard(request: Request): Response | null {
  return rejectForeignOrigin(request);
}

/**
 * Maps a `NEXT_REDIRECT` throw raised by an existing action's guard to the
 * JSON envelope. Route handlers must never use the `redirect()` guards — the
 * digest surfaces here instead. Returns `null` for anything else so real
 * errors still bubble to the framework.
 */
export function redirectError(err: unknown): Response | null {
  if (typeof err !== "object" || err === null || !("digest" in err)) return null;
  const { digest } = err;
  if (typeof digest !== "string" || !digest.startsWith("NEXT_REDIRECT")) return null;
  if (digest.split(";").includes("/login")) {
    return new Response("Unauthorized", { status: 401 });
  }
  return new Response("Forbidden", { status: 403 });
}

/**
 * Read a `?page=` value with the same clamping the doctor pages apply
 * (`app/doctor/appointments/page.tsx`), so the app can page exactly like the
 * web surface. The page size is not caller-settable — the query layer keeps
 * its own `DEFAULT_PAGE_SIZE` (lib/queries/doctor.ts).
 */
export function parsePage(search: { get(k: string): string | null }): number {
  return Math.max(1, Number.parseInt(search.get("page") ?? "1", 10) || 1);
}

// ── Role actors ─────────────────────────────────────────────────────────────
// Each actor delegates to the existing API guard for that tier. No role is
// ever read from the request body, query string or header.

/**
 * Apply the per-user request budget (audit V5).
 *
 * Wraps each actor so the throttle runs AFTER the role guard: an
 * unauthenticated or out-of-role caller still receives its 401/403 rather
 * than a 429 that would reveal the endpoint exists. The key is the resolved
 * user id, not the IP — mobile clients share NAT, and identity is the honest
 * unit here.
 *
 * The budget is generous by design (a native emergency tracker polls every
 * 2–3s and stays well inside it); this bounds abuse, it does not shape normal
 * client behaviour. `Retry-After` is sent so a well-behaved client can back
 * off instead of hammering.
 */
function withThrottle(
  actor: () => Promise<CurrentUser | Response>
): () => Promise<CurrentUser | Response> {
  return async () => {
    const user = await actor();
    if (user instanceof Response) return user; // auth failure passes through untouched

    const { allowed, retryAfterMs } = await authRateLimit.mobileApi(user.id);
    if (!allowed) {
      return NextResponse.json(
        { error: "Too many requests — slow down and retry shortly." },
        {
          status: 429,
          headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) },
        }
      );
    }
    return user;
  };
}

/** Patient: the tier that may only read its own records. */
export const requirePatientActor: () => Promise<CurrentUser | Response> = withThrottle(() =>
  requireApiRole(["patient"])
);

/**
 * Doctor-only mobile areas — emergency history, consultations,
 * online consultations. The mobile app is the doctor app (no receptionist
 * surface), so these endpoints stay doctor-only even though the WEB panel
 * now admits receptionists to the consultation pages (nav audit §1.3).
 * Delegates to the existing doctor-only API guard, which rejects every role
 * that is not `doctor` and therefore never resolves a receptionist to a
 * linked practice owner.
 */
export const requireDoctorActor: () => Promise<CurrentUser | Response> = withThrottle(() =>
  requireApiDoctorOnly(["doctor"])
);

/**
 * Doctor-dashboard area gated by the module permission its page requires
 * (`DOCTOR_ROUTE_PERMISSIONS`).
 *
 * Role list mirrors the doctor pages themselves (`requireRole(["doctor",
 * "receptionist"])`) rather than the wider `/api/doctor/**` handlers: the
 * admin tier lives on `/api/mobile/admin/**` and resolves its scope through
 * `getBusinessScope()`. Admitting `admin`/`manager` here would feed
 * `resolvePracticeDoctorId` a USER id (not a doctor id) and silently return
 * another practice's rows.
 */
export function requireDoctorModule(
  permission: string
): Promise<CurrentUser | Response> {
  return withThrottle(() =>
    requireApiPermission(["doctor", "receptionist"], permission)
  )();
}

export type AdminActor = {
  user: CurrentUser;
  viewerRole: "owner" | "manager";
  scope: BusinessScope;
};

/**
 * Admin tier (business owner + clinic manager) for a `/admin/...` path.
 *
 * Mirrors `requireAdminTier(pathname)` (lib/auth/guard.ts:89): owners bypass
 * module permissions, managers must hold the module, and `ownerOnly` entries
 * always fail for a manager. Roles outside the admin tier get 401/403 from
 * the existing API guard. `getBusinessScope()` supplies the scope — never a
 * caller-supplied clinic, business or doctor id.
 */
export async function requireAdminActor(
  adminPath: string
): Promise<AdminActor | Response> {
  const inner = async (): Promise<CurrentUser | Response> => {
    const user = await requireApiRole(["admin", "manager", "super_admin"]);
    if (user instanceof Response) return user;
    const viewerRole =
      user.role === "admin" || user.role === "super_admin"
        ? ("owner" as const)
        : ("manager" as const);
    if (viewerRole === "manager") {
      const perms = await getUserPermissions(user.id);
      if (!hasAdminModuleAccess(perms, adminPath, viewerRole)) {
        return apiError("Forbidden", 403);
      }
    }
    return user;
  };
  // Throttle on the resolved user id (audit V5) — after the role and module
  // guards, so an unauthorized caller still gets 401/403 rather than a 429.
  const throttled = await withThrottle(inner)();
  if (throttled instanceof Response) return throttled;

  if (isTrialExpired(throttled)) {
    return apiError("Subscription expired", 403);
  }

  const scope = await getBusinessScope();
  if (scope.doctorIds.length > 0 && (await isPracticeAccessExpired(scope.doctorIds))) {
    return apiError("Forbidden", 403);
  }
  return {
    user: throttled,
    viewerRole:
      throttled.role === "admin" || throttled.role === "super_admin"
        ? ("owner" as const)
        : ("manager" as const),
    scope,
  };
}

/** Platform super-admin — strict, no tier flexibility. */
export const requireSuperAdminActor: () => Promise<CurrentUser | Response> = withThrottle(() =>
  requireApiRole(["super_admin"])
);

// ── Scope resolution ────────────────────────────────────────────────────────

/**
 * Resolve the doctor-id read scope for a doctor-dashboard caller.
 *
 * Delegates to the existing helpers the doctor pages use
 * (`resolvePracticeDoctorId` + `listDoctorIdsFor`), so a clinic owner sees
 * the practice, a receptionist sees the assigned clinics and a member doctor
 * sees strictly their own id.
 */
export async function resolveDoctorScope(
  user: CurrentUser
): Promise<number[]> {
  const doctorId = resolvePracticeDoctorId(user);
  return listDoctorIdsFor(user, doctorId);
}

/** Practice-anchor doctor id (never derived from a client-supplied value). */
export function anchorDoctorId(user: CurrentUser): number {
  return resolvePracticeDoctorId(user);
}
