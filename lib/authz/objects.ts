import "server-only";

import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import {
  appointments,
  billings,
  consultations,
  medicalCertificates,
  sosRequests,
  testBookings,
  transactions,
  users,
} from "@/lib/db/schema";
import { hasActiveShareGrant } from "./authorize";
import type { AuthzCaller } from "./authorize";

/**
 * Object resolution (specs/object-access; design D3): per-entity adapters
 * that load the MINIMAL ownership columns for an addressed object and
 * evaluate the caller's relationship to it. One indexed SELECT per decision,
 * request-cached by callers via React cache() where they need reuse.
 *
 * The relationship rules (specs/object-access — patient ownership boundary +
 * specs/tenant-isolation — tenancy boundary):
 *   patient      → the object's patientId IS the caller, or the caller holds
 *                  an active caregiver grant covering the record category
 *   doctor /
 *   receptionist → the object's owning doctor is within the caller's
 *                  server-resolved practice doctor set (or a share grant
 *                  covers the doctor→patient pair)
 *   manager /
 *   admin        → the owning doctor is within the caller's business scope
 *   super_admin  → platform-wide
 */

/** The entity families the object layer resolves. */
export type AuthzEntity =
  | "appointment"
  | "bill"
  | "prescription"
  | "clinical-note"
  | "certificate"
  | "test-booking"
  | "patient"
  | "sos-case"
  | "document";

/** The relationship verdict for one (caller, object) pair. */
export type ObjectContext = {
  accessible: boolean;
  /** How access was granted when it came through a grant edge. */
  viaGrant?: "caregiver" | "share" | null;
  ownerDoctorId?: number | null;
  patientId?: number | null;
};

type OwnershipColumns = {
  ownerDoctorId: number | null;
  patientUserId: number | null;
};

/** Map an entity to its single ownership SELECT. Returns null = no row. */
async function loadOwnership(entity: AuthzEntity, id: number): Promise<OwnershipColumns | null> {
  switch (entity) {
    case "appointment": {
      const [row] = await db
        .select({ doctorId: appointments.doctorId, patientId: appointments.patientId })
        .from(appointments)
        .where(eq(appointments.id, id))
        .limit(1);
      return row ? { ownerDoctorId: row.doctorId, patientUserId: row.patientId } : null;
    }
    case "bill": {
      const [row] = await db
        .select({ doctorId: billings.doctorId, patientId: billings.patientId })
        .from(billings)
        .where(eq(billings.id, id))
        .limit(1);
      return row ? { ownerDoctorId: row.doctorId, patientUserId: row.patientId } : null;
    }
    case "prescription":
    case "clinical-note": {
      const [row] = await db
        .select({ doctorId: consultations.doctorId, patientId: consultations.patientId })
        .from(consultations)
        .where(eq(consultations.id, id))
        .limit(1);
      return row ? { ownerDoctorId: row.doctorId, patientUserId: row.patientId } : null;
    }
    case "certificate": {
      // medical_certificates stores the patient denormalized (name/age/gender
      // strings) — the ownership column is the issuing doctor.
      const [row] = await db
        .select({ doctorId: medicalCertificates.doctorId })
        .from(medicalCertificates)
        .where(eq(medicalCertificates.id, id))
        .limit(1);
      return row ? { ownerDoctorId: row.doctorId, patientUserId: null } : null;
    }
    case "test-booking": {
      const [row] = await db
        .select({ doctorId: testBookings.doctorId, patientId: testBookings.patientId })
        .from(testBookings)
        .where(eq(testBookings.id, id))
        .limit(1);
      return row ? { ownerDoctorId: row.doctorId, patientUserId: row.patientId } : null;
    }
    case "patient": {
      const [row] = await db
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.id, id), eq(users.role, "patient")))
        .limit(1);
      return row ? { ownerDoctorId: null, patientUserId: row.id } : null;
    }
    case "sos-case": {
      const [row] = await db
        .select({ patientId: sosRequests.patientId })
        .from(sosRequests)
        .where(eq(sosRequests.id, id))
        .limit(1);
      return row ? { ownerDoctorId: null, patientUserId: row.patientId } : null;
    }
    case "document": {
      // Ledger attachments live on transactions; the user_id is the owning
      // doctor's USER id (the ledger anchors records on a doctor account —
      // action-scope's anchor rule).
      const [row] = await db
        .select({ userId: transactions.userId })
        .from(transactions)
        .where(eq(transactions.id, id))
        .limit(1);
      return row ? { ownerDoctorId: row.userId, patientUserId: null } : null;
    }
  }
}

/** Does the caller's staff scope cover the owning doctor? */
function staffScopeCovers(caller: AuthzCaller, ownerDoctorId: number | null): boolean {
  if (caller.role === "super_admin") return true;
  if (caller.businessScope) {
    return caller.businessScope.doctorIds.includes(ownerDoctorId ?? -1);
  }
  if (caller.practiceDoctorIds) {
    return caller.practiceDoctorIds.includes(ownerDoctorId ?? -1);
  }
  return false;
}

/**
 * Resolve (caller, entity, id) → ObjectContext. A `null` row and an
 * out-of-scope row are BOTH `accessible: false` — the caller sees the same
 * not-found-equivalent either way (specs/authz-core — denial reasons do not
 * leak existence).
 */
export async function resolveObject(
  caller: AuthzCaller,
  entity: AuthzEntity,
  id: number
): Promise<ObjectContext | null> {
  if (!Number.isInteger(id) || id <= 0) return null;
  const ownership = await loadOwnership(entity, id);
  if (!ownership) return null;

  const ctx: ObjectContext = {
    accessible: false,
    viaGrant: null,
    ownerDoctorId: ownership.ownerDoctorId,
    patientId: ownership.patientUserId,
  };

  // Patient callers: the object must be THEIRS, or caregiver-granted.
  if (caller.role === "patient") {
    if (ownership.patientUserId === caller.userId) {
      ctx.accessible = true;
      return ctx;
    }
    // Caregiver grants are (guardian, patient) PAIRS scoped by category:
    // the grant's categories make a record family readable, but only for the
    // exact patient the grant names. A flat category set would let the
    // guardian of patient A read patient B (pre-landing review, audit run-1).
    const category = entityCategory(entity);
    const grantedCategories =
      category && ownership.patientUserId != null
        ? caller.caregiverGrants.get(ownership.patientUserId)
        : undefined;
    if (category && grantedCategories?.has(category)) {
      ctx.accessible = true;
      ctx.viaGrant = "caregiver";
    }
    return ctx;
  }

  // Doctor-tier / admin-tier: staff scope over the owning doctor.
  if (staffScopeCovers(caller, ownership.ownerDoctorId)) {
    ctx.accessible = true;
    return ctx;
  }

  // The sanctioned cross-boundary edge: an active share grant lets a doctor
  // read the patient's shared categories across clinics (specs/
  // tenant-isolation). Read-only by construction — the caller deciding a
  // WRITE through this edge is refused by the operation gate at the surface.
  if (
    (caller.role === "doctor" || caller.role === "receptionist") &&
    ownership.patientUserId != null &&
    (await hasActiveShareGrant(caller.userId, ownership.patientUserId))
  ) {
    ctx.accessible = true;
    ctx.viaGrant = "share";
  }

  return ctx;
}

/** The caregiver/share grant category an entity belongs to. */
export function entityCategory(entity: AuthzEntity): string | null {
  switch (entity) {
    case "appointment":
      return "appointments";
    case "prescription":
      return "prescriptions";
    case "clinical-note":
      return "prescriptions"; // clinical notes ride the encounter record
    case "certificate":
      return "reports";
    case "test-booking":
      return "reports";
    case "bill":
      return "bills";
    case "patient":
    case "sos-case":
    case "document":
      return null; // core identity/emergency/financial objects are not grantable
  }
}
