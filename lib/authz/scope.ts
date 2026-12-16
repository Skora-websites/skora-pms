import "server-only";

import { inArray, sql, type AnyColumn, type SQL } from "drizzle-orm";

import type { AuthzCaller } from "./authorize";

/**
 * Scope-builder helpers (design D4; specs/authz-enforcement-coverage —
 * services and query paths enforce the same floor as routes, in the query
 * itself). Each helper turns the caller's SERVER-RESOLVED scope into the
 * WHERE fragments the query composes — a caller-supplied id can never widen
 * or bypass a filter built here.
 *
 * Fail-closed contract: a caller whose tier needs a staff scope but carries
 * none (or an empty one) gets a literal FALSE fragment — the query returns
 * nothing and writes nothing. Only super_admin is scope-unrestricted (the
 * matrix's platform role). Callers MUST compose every fragment these return;
 * an empty array means "no restriction", which only super_admin receives.
 */

/** The fail-closed fragment: matches no row, permits no write. */
const DENY_ALL = sql`false`;

/**
 * Filter rows by the owning doctor within the caller's staff scope
 * (practice doctor set for doctor/receptionist tier, business-scope doctors
 * for manager/admin tier — the same precedence the object layer uses).
 */
export function practiceDoctorFilter(caller: AuthzCaller, column: AnyColumn): SQL[] {
  if (caller.role === "super_admin") return [];
  const ids =
    caller.businessScope?.doctorIds ??
    caller.practiceDoctorIds ??
    null;
  if (!ids || ids.length === 0) return [DENY_ALL];
  return [inArray(column, ids)];
}

/** Filter rows by the owning business id within the caller's business scope. */
export function businessIdFilter(caller: AuthzCaller, column: AnyColumn): SQL[] {
  if (caller.role === "super_admin") return [];
  const ids = caller.businessScope?.businessIds ?? null;
  if (!ids || ids.length === 0) return [DENY_ALL];
  return [inArray(column, ids)];
}

/** Filter rows by the owning clinic id within the caller's business scope. */
export function clinicIdFilter(caller: AuthzCaller, column: AnyColumn): SQL[] {
  if (caller.role === "super_admin") return [];
  const ids = caller.businessScope?.clinicIds ?? null;
  if (!ids || ids.length === 0) return [DENY_ALL];
  return [inArray(column, ids)];
}

/**
 * Filter a patient-id column for a PATIENT-tier caller: their own user id
 * plus the patients their active caregiver grants name (specs/object-access
 * — grant-scoped reads filter at the record level; the PAIR is the grant).
 * Any other role is fail-closed here: staff callers scope their patient
 * rows through the owning doctor (practiceDoctorFilter), never through a
 * patient-id column alone.
 */
export function patientScopeFilter(caller: AuthzCaller, column: AnyColumn): SQL[] {
  if (caller.role !== "patient") return [DENY_ALL];
  const ids = [caller.userId, ...caller.caregiverGrants.keys()];
  return [inArray(column, ids)];
}

/**
 * The patient user id a patient-tier caller may write as: their own id only.
 * A caregiver grant is READ access — it never appears in a write identity.
 * Any other role gets null (the caller must resolve identity another way).
 */
export function selfPatientId(caller: AuthzCaller): number | null {
  return caller.role === "patient" ? caller.userId : null;
}

/**
 * Does the caller's scope give them ANY reach at all? Services use this for
 * the fail-closed entry check (spec: a service with no resolved scope returns
 * no rows and performs no writes) — super_admin and any caller whose scope
 * arrays are populated pass.
 */
export function scopeHasReach(caller: AuthzCaller): boolean {
  if (caller.role === "super_admin") return true;
  if (caller.role === "patient") return true; // self-ownership is the reach
  return Boolean(
    (caller.practiceDoctorIds && caller.practiceDoctorIds.length > 0) ||
      (caller.businessScope &&
        (caller.businessScope.doctorIds.length > 0 ||
          caller.businessScope.clinicIds.length > 0 ||
          caller.businessScope.businessIds.length > 0))
  );
}
