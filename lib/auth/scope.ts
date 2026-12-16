/**
 * Business-scope resolution for the admin/manager dashboard tier.
 *
 * SERVER-ONLY: imports the DB and must never be pulled into a client
 * component (same rule as `lib/auth/server-permissions.ts`).
 *
 * Hierarchy: an `admin` (business owner) owns one-or-more `businesses`; each
 * business groups clinics (`business_clinics` → `doctor_clinics`); `manager`
 * users are assigned to individual clinics (`clinic_managers`).
 *
 * The scope's `doctorIds` is the bridge to the existing query layer: every
 * clinical/financial query in `lib/queries/doctor.ts` accepts a doctor-id
 * list, so owner/manager pages resolve business → clinics → doctor ids once
 * here and reuse the query layer unchanged.
 */

import "server-only";

import { cache } from "react";
import { redirect } from "next/navigation";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  businesses,
  businessClinics,
  clinicDoctors,
  clinicManagers,
  doctorClinics,
} from "@/lib/db/schema";
import { getCurrentUser } from "./user";

export type BusinessScope = {
  /** How the viewer reaches the data. */
  viewerRole: "owner" | "manager";
  /** Businesses visible to the viewer. */
  businessIds: number[];
  /** Clinics visible to the viewer (within those businesses). */
  clinicIds: number[];
  /**
   * Doctor ids owning/working at those clinics — pass this to the existing
   * doctor-scoped query layer (appointments, billings, transactions, …).
   */
  doctorIds: number[];
};

/**
 * The user-taking core of the business-scope resolution — NO session read,
 * NO redirect: callers already hold the authenticated user (the wrapper
 * builds caller contexts from it; tests can drive it directly). The
 * super-admin dual hat (audit F4): a platform super admin who also owns an
 * active business gets OWNER scope inside the /admin tier.
 */
export async function businessScopeForUser(user: {
  id: number;
  role: string;
}): Promise<BusinessScope> {
  if (user.role === "super_admin") {
    const ownedBusinesses = await db
      .select({ id: businesses.id })
      .from(businesses)
      .where(and(eq(businesses.ownerId, user.id), eq(businesses.isActive, true)));
    if (ownedBusinesses.length > 0) {
      return resolveOwnerScope(user.id);
    }
    return resolveSuperAdminScope();
  }
  if (user.role === "admin") {
    return resolveOwnerScope(user.id);
  }
  if (user.role === "manager") {
    return resolveManagerScope(user.id);
  }
  // Non-admin-tier roles have no business scope (the caller passes null).
  return { viewerRole: "manager", businessIds: [], clinicIds: [], doctorIds: [] };
}

/**
 * Resolve what the current admin/manager may see. Redirects to /login when
 * unauthenticated and to the viewer's role home when the role isn't part of
 * the admin tier (mirrors `requireRole` semantics).
 *
 * React-cached per request so a page + its actions share one resolution.
 */
export const getBusinessScope = cache(async (): Promise<BusinessScope> => {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "admin" && user.role !== "manager" && user.role !== "super_admin") {
    redirect("/login");
  }
  return businessScopeForUser(user);
});

/** Super Admins see all active businesses, clinics, and doctors across the entire platform. */
export async function resolveSuperAdminScope(): Promise<BusinessScope> {
  const allBusinesses = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(eq(businesses.isActive, true));
  const businessIds = allBusinesses.map((b) => b.id);

  const allClinics = await db
    .select({ id: doctorClinics.id })
    .from(doctorClinics)
    .where(eq(doctorClinics.isActive, true));
  const clinicIds = allClinics.map((c) => c.id);

  const doctorIds = await doctorIdsForClinics(clinicIds);
  return { viewerRole: "owner", businessIds, clinicIds, doctorIds };
}

/** Owners see every clinic of every business they own. */
export async function resolveOwnerScope(ownerId: number): Promise<BusinessScope> {
  const ownedBusinesses = await db
    .select({ id: businesses.id })
    .from(businesses)
    .where(and(eq(businesses.ownerId, ownerId), eq(businesses.isActive, true)));
  const businessIds = ownedBusinesses.map((b) => b.id);
  if (businessIds.length === 0) {
    return { viewerRole: "owner", businessIds: [], clinicIds: [], doctorIds: [] };
  }

  const clinicRows = await db
    .select({ clinicId: businessClinics.clinicId })
    .from(businessClinics)
    .where(inArray(businessClinics.businessId, businessIds));
  const clinicIds = [...new Set(clinicRows.map((r) => r.clinicId))];

  const doctorIds = await doctorIdsForClinics(clinicIds);
  return { viewerRole: "owner", businessIds, clinicIds, doctorIds };
}

/** Managers see only the (active) clinics they're assigned to. */
export async function resolveManagerScope(managerId: number): Promise<BusinessScope> {
  const assignmentRows = await db
    .select({ businessId: clinicManagers.businessId, clinicId: clinicManagers.clinicId })
    .from(clinicManagers)
    .where(and(eq(clinicManagers.userId, managerId), eq(clinicManagers.isActive, true)));
  if (assignmentRows.length === 0) {
    return { viewerRole: "manager", businessIds: [], clinicIds: [], doctorIds: [] };
  }

  // A deactivated clinic must not keep feeding its doctors into the manager's
  // scope: only clinics that are still active count (audit M4). The same rule
  // one level up: a deactivated business must not stay in a manager's scope
  // through its still-active clinics (super-admin audit F2) — owners already
  // lose inactive businesses, so all three resolvers now agree.
  const activeClinicRows = await db
    .select({ id: doctorClinics.id, businessId: businessClinics.businessId })
    .from(doctorClinics)
    .innerJoin(businessClinics, eq(businessClinics.clinicId, doctorClinics.id))
    .innerJoin(businesses, eq(businesses.id, businessClinics.businessId))
    .where(
      and(
        inArray(doctorClinics.id, assignmentRows.map((r) => r.clinicId)),
        eq(doctorClinics.isActive, true),
        eq(businesses.isActive, true),
      ),
    );
  if (activeClinicRows.length === 0) {
    return { viewerRole: "manager", businessIds: [], clinicIds: [], doctorIds: [] };
  }

  const businessIds = [...new Set(activeClinicRows.map((r) => r.businessId))];
  const clinicIds = [...new Set(activeClinicRows.map((r) => r.id))];
  const doctorIds = await doctorIdsForClinics(clinicIds);
  return { viewerRole: "manager", businessIds, clinicIds, doctorIds };
}

/**
 * Doctors whose data belongs to the given clinics: every active member of
 * `clinic_doctors` PLUS the clinic owner (the `doctor_clinics.doctorId` row
 * itself — the owner keeps a member row via migration 0004, but guard
 * against legacy gaps by unioning the owner id).
 */
export async function doctorIdsForClinics(clinicIds: number[]): Promise<number[]> {
  if (clinicIds.length === 0) return [];

  const [memberRows, ownerRows] = await Promise.all([
    // Active members of the clinics (the owner holds a member row too via
    // migration 0004, but union the clinic-owner id to cover legacy gaps).
    db
      .select({ doctorId: clinicDoctors.doctorId })
      .from(clinicDoctors)
      .where(and(inArray(clinicDoctors.clinicId, clinicIds), eq(clinicDoctors.isActive, true))),
    db
      .select({ ownerId: doctorClinics.doctorId })
      .from(doctorClinics)
      .where(inArray(doctorClinics.id, clinicIds)),
  ]);

  const ids = new Set<number>();
  for (const r of memberRows) ids.add(r.doctorId);
  for (const r of ownerRows) ids.add(r.ownerId);
  return [...ids];
}

