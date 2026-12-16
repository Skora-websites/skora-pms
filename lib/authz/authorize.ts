import "server-only";

import { cache } from "react";
import { and, eq, gte, lte } from "drizzle-orm";

import { db } from "@/lib/db";
import { caregiverGrants, recordShareGrants } from "@/lib/db/schema";
import { getUserPermissions } from "@/lib/auth/user";
import { auditLog } from "@/lib/security/audit-log";
import {
  capabilityAreas,
  effectiveOperations,
  matrixGrant,
  type AuthzOperation,
  type CapabilityArea,
  type AuthzRole,
} from "./matrix";

/**
 * The authorization decision API (specs/authz-core; design D1/D3).
 *
 * ONE decision point every protected surface goes through AFTER its tier
 * guard: caller + area + operation + object context → allow, or a structured
 * denial. The engine reads the matrix (`./matrix`), the caller's spatie
 * module grants, and — via the object layer (`./objects`) — the caller's
 * RELATIONSHIP to the target object (ownership, practice scope, clinic
 * membership, caregiver grant, share grant).
 *
 * Denial policy (specs/authz-core — denial reasons do not leak existence):
 *   401  no session
 *   403  role/module lacks authority (AUTHZ_ROLE_DENIED)
 *   404  object exists but is outside the caller's scope, answered
 *        IDENTICALLY to a nonexistent object whenever the id space is
 *        guessable (AUTHZ_SCOPE_DENIED)
 */

/** What the caller is trying to do, in engine vocabulary. */
export type AuthzCall = {
  /** Capability area (matrix rows). */
  area: CapabilityArea;
  /** Operation within the area. */
  operation: AuthzOperation;
};

/** The decision result. `allowed` callers proceed; denials carry the class. */
export type AuthzDecision =
  | { allowed: true }
  | { allowed: false; status: 401 | 403 | 404; code: "AUTHZ_ROLE_DENIED" | "AUTHZ_SCOPE_DENIED" | "UNAUTHENTICATED"; reason: string };

/** Resolved caller context — built once per request from the session user. */
export type AuthzCaller = {
  userId: number;
  role: AuthzRole;
  /** spatie module permissions granted to THIS user (module-gated roles). */
  grantedModules: Set<string>;
  /** Server-resolved practice doctor ids (doctor-tier staff scopes). */
  practiceDoctorIds: number[] | null;
  /** Server-resolved business/clinic scope (admin/manager tiers). */
  businessScope: { businessIds: number[]; clinicIds: number[]; doctorIds: number[] } | null;
  /** Active caregiver grants where this user is the GUARDIAN, keyed by the
  * granted patient: patientUserId → the record categories that grant
  * covers. The PAIR is the grant; the category set is only its scope. */
  caregiverGrants: Map<number, Set<string>>;
};

/**
 * Build the caller context from a session user + precomputed scope inputs.
 * EVERY scope input here is server-resolved (getBusinessScope,
 * getPracticeDoctorIds) — client-supplied ids NEVER reach this function
 * (specs/authz-core — client-supplied scope values cannot self-authorize).
 */
export const buildCaller = cache(
  async (input: {
    userId: number;
    role: string;
    practiceDoctorIds?: number[] | null;
    businessScope?: { businessIds: number[]; clinicIds: number[]; doctorIds: number[] } | null;
  }): Promise<AuthzCaller> => {
    const role = normalizeRole(input.role);
    const perms = await getUserPermissions(input.userId);
    const caregiverGrants = await loadCaregiverGrants(input.userId);

    return {
      userId: input.userId,
      role,
      grantedModules: new Set(perms),
      practiceDoctorIds: input.practiceDoctorIds ?? null,
      businessScope: input.businessScope ?? null,
      caregiverGrants,
    };
  }
);

function normalizeRole(role: string): AuthzRole {
  return (AUTHZ_ROLE_SET.has(role as AuthzRole) ? role : "patient") as AuthzRole;
}

const AUTHZ_ROLE_SET = new Set<string>([
  "patient",
  "doctor",
  "receptionist",
  "manager",
  "admin",
  "super_admin",
]);

/** Active caregiver grants for THIS guardian, keyed by the granted patient.
 * A grant row is one (guardian, patient) pair whose categories scope what
 * that pair may read — the map keeps the pair bound to its categories so a
 * grant for patient A can never unlock patient B. */
async function loadCaregiverGrants(userId: number): Promise<Map<number, Set<string>>> {
  const rows = await db
    .select({ patientUserId: caregiverGrants.patientUserId, categories: caregiverGrants.categories })
    .from(caregiverGrants)
    .where(
      and(eq(caregiverGrants.guardianUserId, userId), eq(caregiverGrants.status, "active"))
    );
  const map = new Map<number, Set<string>>();
  for (const row of rows) {
    const set = map.get(row.patientUserId) ?? new Set<string>();
    for (const c of asCategories(row.categories)) set.add(c);
    map.set(row.patientUserId, set);
  }
  return map;
}

function asCategories(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((c): c is string => typeof c === "string");
}

/** Is there an ACTIVE, unexpired share grant for (doctor, patient)? */
export async function hasActiveShareGrant(
  doctorUserId: number,
  patientUserId: number
): Promise<boolean> {
  const now = new Date();
  const rows = await db
    .select({ id: recordShareGrants.id })
    .from(recordShareGrants)
    .where(
      and(
        eq(recordShareGrants.receivingDoctorId, doctorUserId),
        eq(recordShareGrants.patientUserId, patientUserId),
        eq(recordShareGrants.status, "active"),
        lte(recordShareGrants.validFrom, now),
        gte(recordShareGrants.validUntil, now)
      )
    )
    .limit(1);
  return rows.length > 0;
}

/**
 * THE decision. `object` is the resolved relationship result from
 * `./objects` (null = no access path). The structural matrix decides the
 * role/operation floor; the object layer decides the relationship.
 */
export function decide(
  caller: AuthzCaller,
  call: AuthzCall,
  object: { accessible: boolean; viaGrant?: string | null } | null
): AuthzDecision {
  // No authority at all → role denial (403) — the caller class may not even probe.
  const floor = decideFloor(caller, call);
  if (!floor.allowed) return floor;

  // Grant edges are READ-ONLY (specs/tenant-isolation — a grant confers no
  // write path on any surface): a create/update/delete whose ONLY access
  // path to the object is a caregiver or share grant is refused regardless
  // of the caller's role authority. The refusal answers 403 with the grant
  // named — the caller KNOWS the object exists through the grant, so the
  // not-found-equivalent would lie.
  if (
    object?.accessible &&
    object.viaGrant &&
    call.operation !== "list" &&
    call.operation !== "read"
  ) {
    return {
      allowed: false,
      status: 403,
      code: "AUTHZ_ROLE_DENIED",
      reason: `Access to this record is read-only (via ${object.viaGrant} grant).`,
    };
  }

  // Authority exists; the object must be inside the caller's scope.
  if (!object?.accessible) {
    return {
      allowed: false,
      status: 404,
      code: "AUTHZ_SCOPE_DENIED",
      reason: "Not found.",
    };
  }

  return { allowed: true };
}

/**
 * The authority floor alone — the role/operation half of `decide()`, for
 * surfaces whose object scope is enforced elsewhere (list queries scoped in
 * SQL; design D4). A floor denial is always 403.
 */
export function decideFloor(caller: AuthzCaller, call: AuthzCall): AuthzDecision {
  const ops = effectiveOperations(call.area, caller.role, caller.grantedModules);
  if (!ops.has(call.operation)) {
    return {
      allowed: false,
      status: 403,
      code: "AUTHZ_ROLE_DENIED",
      reason: `Role '${caller.role}' may not ${call.operation} ${call.area}.`,
    };
  }
  return { allowed: true };
}

/** Audit a denial (specs/authz-core + tenant-isolation — attempts visible). */
export async function auditDenial(input: {
  caller: AuthzCaller;
  call: AuthzCall;
  decision: AuthzDecision;
  objectId?: string | number | null;
  crossBoundary?: boolean;
}): Promise<void> {
  await auditLog({
    userId: input.caller.userId,
    action: "authz_denied",
    metadata: {
      area: input.call.area,
      operation: input.call.operation,
      decision: input.decision.allowed ? null : input.decision.code,
      objectId: input.objectId ?? null,
      crossBoundary: input.crossBoundary ?? false,
    },
  });
}

/** Audit an accepted cross-boundary read (caregiver/share grant use). */
export async function auditGrantUse(input: {
  caller: AuthzCaller;
  area: CapabilityArea;
  via: string;
  objectId: string | number;
}): Promise<void> {
  await auditLog({
    userId: input.caller.userId,
    action: "authz_grant_used",
    metadata: { area: input.area, via: input.via, objectId: input.objectId },
  });
}

/** Areas, for the surface-level walker (negative suite generation). */
export { capabilityAreas };
