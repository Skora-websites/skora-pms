import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { getCurrentUser, getUserPermissions, hasPermission, homePathForRole, isTrialExpired, type CurrentUser } from "./user";
import { getBusinessScope } from "./scope";
import { isPracticeAccessExpired } from "@/lib/queries/packages";
import { checkSameOriginHeaders } from "@/lib/security/csrf";
import { authRateLimit } from "@/lib/security/rate-limit";
import {
  hasAdminModuleAccess,
  firstPermittedAdminPath,
  type AdminNavPerm,
} from "./permissions";

/** Redirects to /login when unauthenticated, or to the user's home when the role doesn't match. */
export async function requireRole(roles: string[]) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!roles.includes(user.role)) redirect(homePathForRole(user.role));
  return user;
}

/**
 * API-route variant of requireRole: returns the user on success, or a ready
 * Response (401/403) for the handler to return. Route handlers must never
 * use the redirect() guards — next/navigation's redirect degrades to an
 * opaque 307 there, sending authenticated tenants chasing an HTML page
 * instead of answering with a machine-readable status (the NV-1 regression
 * class: an owner must get exactly 403 on /api/super-admin/*).
 */
/**
 * Session + CSRF + request budget, with NO role decision — the role half of
 * every authorization belongs to the matrix via lib/authz (specs/
 * authz-enforcement-coverage: no route performs its own role comparison
 * outside the decision function). Routes resolve the session here, then hand
 * the user to `authorizeFloor` / `authorizeObject`.
 */
export async function requireApiUser(): Promise<CurrentUser | Response> {
  const user = await getCurrentUser();
  if (!user) return new Response("Unauthorized", { status: 401 });

  // CSRF origin check (audit V9) — AUTOMATIC now, not opt-in per route. The
  // /api/** handlers are plain endpoints authenticated by the session cookie,
  // and sameSite:lax does not block same-site requests, so every route that
  // resolves a user through these guards rejects a foreign Origin. Absent
  // Origin (native app, curl, webhooks) passes — see lib/security/csrf.ts for
  // why absence is safe. Runs AFTER auth so an unauthenticated caller still
  // gets its 401 rather than a 403 revealing the endpoint exists (the same
  // ordering the mobile namespace's csrfGuard documents).
  const originCheck = checkSameOriginHeaders(await headers());
  if (!originCheck.ok) return new Response("Forbidden", { status: 403 });

  // Per-user request budget (audit V12) — AUTOMATIC for every guard-protected
  // route. Same ordering rationale: only an authenticated, in-role caller can
  // consume their budget, and a 429 never masks an auth failure. Mobile routes
  // keep their own identical-budget bucket; the two bind at the same rate.
  const throttle = await authRateLimit.apiGuard(user.id);
  if (!throttle.allowed) {
    return new Response(
      JSON.stringify({ error: "Too many requests — slow down and retry shortly." }),
      {
        status: 429,
        headers: {
          "Content-Type": "application/json",
          "Retry-After": String(Math.max(1, Math.ceil(throttle.retryAfterMs / 1000))),
        },
      }
    );
  }

  return user;
}


/**
 * Admin-tier page guard for the /admin shell: admits admins (owners) and
 * managers only, then enforces the per-route module map server-side (before
 * page data is fetched) — the same x-pathname pattern as the doctor layout.
 *
 * Returns the user plus their resolved viewerRole so pages/actions can
 * branch without re-deriving it.
 */
export async function requireAdminTier(pathname?: string) {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" && user.role !== "manager") {
    redirect(homePathForRole(user.role));
  }
  const viewerRole = user.role === "admin" ? ("owner" as const) : ("manager" as const);

  // Practice-plan gate (audit V3): the plan that governs this tier lives on
  // the anchor doctor's row — the plan the owner pays for. An expired plan
  // stops the whole admin tier, mirroring the doctor shell's /trial-expired
  // bounce; self-serve renewal is offered on that page for owners too.
  const scope = await getBusinessScope();
  if (scope.doctorIds.length > 0 && (await isPracticeAccessExpired(scope.doctorIds))) {
    redirect("/trial-expired");
  }

  if (pathname) {
    const perms =
      viewerRole === "owner" ? new Set<string>() : await getUserPermissions(user.id);
    if (!hasAdminModuleAccess(perms, pathname, viewerRole)) {
      const target = firstPermittedAdminPath(perms, viewerRole);
      // Avoid a redirect loop when the fallback is the page itself (a manager
      // with zero modules landing on /admin) — same escape as the doctor
      // layout, but land on an ADMIN-scoped explanation instead of the public
      // marketing site, which told the manager nothing (audit L5).
      redirect(target === pathname ? "/admin/no-access" : target);
    }
  }

  return { user, viewerRole };
}

/**
 * Server-action guard for admin-tier writes. Managers must hold the module
 * permission; owners always pass. Returns null (don't throw — callers reply
 * with a user-facing error, matching requireDoctorPermission's contract)
 * when the caller lacks the module; owner-only modules additionally need
 * `viewerRole: "owner"`.
 */
export async function requireAdminPermission(
  permission: AdminNavPerm,
  opts: { ownerOnly?: boolean } = {}
): Promise<{ user: CurrentUser; viewerRole: "owner" | "manager" } | null> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" && user.role !== "manager") {
    redirect(homePathForRole(user.role));
  }
  if (user.role === "manager") {
    if (opts.ownerOnly) return null;
    const ok = await hasPermission(user.id, permission);
    if (!ok) return null;
  }
  const scope = await getBusinessScope();
  if (scope.doctorIds.length > 0 && (await isPracticeAccessExpired(scope.doctorIds))) {
    return null;
  }
  return {
    user,
    viewerRole: user.role === "admin" ? ("owner" as const) : ("manager" as const),
  };
}
