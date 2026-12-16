import "server-only";

import { NextResponse } from "next/server";
import { errorBody, REQUEST_ID_HEADER, requestIdFor } from "@/lib/api/http";
import { codeForStatus } from "@/lib/api/error-codes";
import { businessScopeForUser } from "@/lib/auth/scope";
import type { CurrentUser } from "@/lib/auth/user";
import { getPracticeDoctorIds } from "@/lib/queries/clinic";

import {
  auditDenial,
  auditGrantUse,
  buildCaller,
  decide,
  decideFloor,
  type AuthzCall,
  type AuthzCaller,
  type AuthzDecision,
} from "./authorize";
import { resolveObject, type AuthzEntity, type ObjectContext } from "./objects";
import { scopeHasReach } from "./scope";
import type { AuthzOperation, CapabilityArea } from "./matrix";

/**
 * The request-layer authorization wrapper (design D1; specs/
 * authz-enforcement-coverage — every authenticated surface reaches the
 * decision function through ONE path).
 *
 * Routes resolve their session user with the actor helpers they already use
 * (requireApiRole / requirePatientActor / … — which also carry CSRF and the
 * per-user request budget), then hand the user here. This module does
 * everything authorization-shaped:
 *
 *   authorizeFloor  → the role/operation authority floor (403 on failure).
 *                     Use for list routes and routes whose scope is enforced
 *                     in the query itself (design D4).
 *   authorizeObject → floor + the object layer's relationship verdict for one
 *                     addressed record (404 on failure, identical to
 *                     nonexistent). Use for detail/write/download routes.
 *
 * Scope inputs are resolved SERVER-SIDE here — the request never contributes
 * a doctor/clinic/business id to any decision (specs/authz-core).
 */

/** Allow: the caller may proceed (floor only, or with the object resolved). */
export type AuthzAllow = { ok: true; caller: AuthzCaller };

/** Deny: everything the route needs to answer the client. */
export type AuthzDeny = {
  ok: false;
  status: 401 | 403 | 404;
  code: "AUTHZ_ROLE_DENIED" | "AUTHZ_SCOPE_DENIED" | "AUTHZ_FIELD_DENIED" | "UNAUTHENTICATED";
  reason: string;
};

export type AuthzVerdict = AuthzAllow | AuthzDeny;

/** Server-resolved scope inputs per tier — the same resolution the pages use. */
async function scopeFor(user: CurrentUser): Promise<{
  practiceDoctorIds: number[] | null;
  businessScope: Awaited<ReturnType<typeof businessScopeForUser>> | null;
}> {
  if (user.role === "doctor" || user.role === "receptionist") {
    return { practiceDoctorIds: await getPracticeDoctorIds(user.id), businessScope: null };
  }
  if (user.role === "admin" || user.role === "manager" || user.role === "super_admin") {
    return { practiceDoctorIds: null, businessScope: await businessScopeForUser(user) };
  }
  // Patients (and any unknown role — buildCaller normalizes fail-closed)
  // carry no staff scope.
  return { practiceDoctorIds: null, businessScope: null };
}

/** Build the request-cached caller context for an authenticated user. */
export const callerFor = async (user: CurrentUser): Promise<AuthzCaller> => {
  const scope = await scopeFor(user);
  return buildCaller({
    userId: user.id,
    role: user.role,
    practiceDoctorIds: scope.practiceDoctorIds,
    businessScope: scope.businessScope,
  });
};

/**
 * The role/operation authority floor. The role floor denial (403) fires
 * BEFORE any object lookup — a caller class with no authority in the area
 * cannot even probe for ids.
 */
export async function authorizeFloor(
  user: CurrentUser,
  area: CapabilityArea,
  operation: AuthzOperation
): Promise<AuthzVerdict> {
  const caller = await callerFor(user);
  const call: AuthzCall = { area, operation };
  const decision = decideFloor(caller, call);
  const verdict = decisionToVerdict(caller, call, decision);
  if (!verdict.ok) return verdict;
  // Fail-closed scope (specs/authz-enforcement-coverage — a service entry
  // point refuses a caller whose context lacks the resolved scope): staff
  // tiers with an empty server-resolved scope reach nothing, whatever ids
  // the request carries. Patients own themselves; super_admin is platform.
  if (!scopeHasReach(caller)) {
    const deny = {
      allowed: false as const,
      status: 404 as const,
      code: "AUTHZ_SCOPE_DENIED" as const,
      reason: "Not found.",
    };
    void auditDenial({ caller, call, decision: deny }).catch(() => {});
    return { ok: false, status: deny.status, code: deny.code, reason: deny.reason };
  }
  return verdict;
}

/**
 * Floor + object relationship for one addressed record. The denial answers
 * 404 identically for a nonexistent id and an out-of-scope one (denial
 * reasons do not leak existence).
 */
export async function authorizeObject(
  user: CurrentUser,
  area: CapabilityArea,
  operation: AuthzOperation,
  entity: AuthzEntity,
  id: number | string | null | undefined
): Promise<AuthzVerdict & { object?: ObjectContext }> {
  const caller = await callerFor(user);
  const call: AuthzCall = { area, operation };

  const numericId = typeof id === "string" ? Number.parseInt(id, 10) : id;
  if (typeof numericId !== "number" || !Number.isInteger(numericId) || numericId <= 0) {
    // Malformed ids answer the same not-found-equivalent as unknown ones.
    return {
      ok: false,
      status: 404,
      code: "AUTHZ_SCOPE_DENIED",
      reason: "Not found.",
    };
  }

  const object = await resolveObject(caller, entity, numericId);
  const decision = decide(caller, call, object ?? { accessible: false });
  const verdict = decisionToVerdict(caller, call, decision, numericId);
  if (!verdict.ok) return verdict;
  // Fail-closed scope, same contract as the floor (empty staff scope
  // reaches nothing — specs/authz-enforcement-coverage).
  if (!scopeHasReach(caller)) {
    return {
      ok: false,
      status: 404,
      code: "AUTHZ_SCOPE_DENIED",
      reason: "Not found.",
    };
  }

  if (object?.viaGrant) {
    await auditGrantUse({
      caller,
      area,
      via: object.viaGrant,
      objectId: numericId,
    });
  }
  return { ok: true, caller, object: object ?? undefined };
}

function decisionToVerdict(
  caller: AuthzCaller,
  call: AuthzCall,
  decision: AuthzDecision,
  objectId?: number
): AuthzVerdict {
  if (decision.allowed) return { ok: true, caller };
  void auditDenial({ caller, call, decision, objectId }).catch(() => {
    // Audit failures never upgrade or downgrade the client's answer.
  });
  return { ok: false, status: decision.status, code: decision.code, reason: decision.reason };
}

/**
 * The ready Response for a denial verdict — the machine-readable code in the
 * kernel's envelope, the correlation id echoed. Routes return this directly.
 */
export function denialResponse(deny: AuthzDeny, request?: Request): Response {
  const body = errorBody(deny.reason, deny.code, request ? requestIdFor(request) : crypto.randomUUID());
  if (request) {
    const requestId = body.requestId;
    return NextResponse.json(body, {
      status: deny.status,
      headers: { [REQUEST_ID_HEADER]: requestId },
    });
  }
  return NextResponse.json(body, { status: deny.status });
}

/** One-call form for handlers: verdict → response. */
export function verdictResponse(
  verdict: AuthzVerdict,
  request?: Request
): Response | null {
  return verdict.ok ? null : denialResponse(verdict, request);
}
