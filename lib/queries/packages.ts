/**
 * Practice plan reads — joins the pure entitlement rules in
 * lib/packages/entitlements.ts to the doctor row that carries the plan.
 *
 * `users.package_id` is the ONLY place a plan is stored; it is written by
 * payment fulfillment (lib/packages/fulfillment.ts). NULL = trial/legacy =
 * full access. Seats are counted from `users.doctor_id`, which is how staff
 * rows link to their practice owner (app/doctor/staff/actions.ts).
 */

import { and, desc, eq, inArray, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { packagePayments, users, type LandingItem } from "@/lib/db/schema";
import {
  resolveEntitlements,
  type Entitlements,
} from "@/lib/packages/entitlements";
import { getPackagePlan, listActivePackages } from "@/lib/packages/catalog";
import type { PackagePlan } from "@/lib/packages/config";
import { isTrialExpired } from "@/lib/auth/trial";

/** Plan id of the practice owner (NULL while they are on trial). */async function getPracticePackageId(doctorId: number): Promise<string | null> {
  const [row] = await db
    .select({ packageId: users.packageId })
    .from(users)
    .where(eq(users.id, doctorId))
    .limit(1);
  return row?.packageId ?? null;
}

/**
 * Staff accounts already linked to a practice — the seat count. Accepts one
 * anchor doctor (a doctor's own practice) or a list (every doctor of a
 * business, so an owner's seat count covers their whole business).
 */
export async function countPracticeStaff(doctorId: number | number[]): Promise<number> {
  const ids = [...new Set(Array.isArray(doctorId) ? doctorId : [doctorId])].filter(
    (id) => Number.isInteger(id) && id > 0
  );
  if (ids.length === 0) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)` })
    .from(users)
    .where(
      and(
        inArray(users.role, ["receptionist", "manager"]),
        or(inArray(users.doctorId, ids), inArray(users.referenceRoleId, ids))
      )
    );
  return Number(row?.n ?? 0);
}

/**
 * Entitlements of the PRACTICE — a plan belongs to the practice, not to the
 * person acting, so it resolves from the anchor doctor's row. For a doctor
 * owner that row is their own; for a staff caller it is their practice owner,
 * which is exactly whose plan limits what the practice may do.
 */
export async function getPracticeEntitlements(doctorId: number): Promise<Entitlements> {
  const packageId = await getPracticePackageId(doctorId);
  const plan = packageId ? await getPackagePlan(packageId) : null;
  return resolveEntitlements({ role: "doctor", packageId }, plan);
}

type PracticePlanSummary = {
  entitlements: Entitlements;
  /** Practice owner's access expiry — the same value the layout guard reads. */
  accessUntil: Date | null;
  accessExpired: boolean;
  staffSeatsUsed: number;
  payments: {
    id: number;
    packageName: string;
    period: string;
    amount: number;
    status: string;
    accessUntil: Date | null;
    createdAt: Date | null;
  }[];
};

/**
 * Shared body: the plan reads the anchor doctor's row (whose `package_id` /
 * `trial_ends_at` carry the practice plan), seats count over `seatDoctorIds`
 * (one practice, or every doctor of a business), and payments belong to
 * `paymentUserId` (the viewer's own when they are a doctor, else the anchor).
 */
async function summarizePlan(input: {
  anchorDoctorId: number;
  seatDoctorIds: number[];
  paymentUserId: number;
}): Promise<PracticePlanSummary> {
  const [planRow, staffCount, payments] = await Promise.all([
    db
      .select({ packageId: users.packageId, trialEndsAt: users.trialEndsAt })
      .from(users)
      .where(eq(users.id, input.anchorDoctorId))
      .limit(1)
      .then((rows) => rows[0]),
    countPracticeStaff(input.seatDoctorIds),
    db
      .select({
        id: packagePayments.id,
        packageName: packagePayments.packageName,
        period: packagePayments.period,
        amount: packagePayments.amount,
        status: packagePayments.status,
        accessUntil: packagePayments.accessUntil,
        createdAt: packagePayments.createdAt,
      })
      .from(packagePayments)
      .where(eq(packagePayments.userId, input.paymentUserId))
      .orderBy(desc(packagePayments.createdAt))
      .limit(10),
  ]);

  const owner = { role: "doctor", packageId: planRow?.packageId ?? null };
  const accessUntil = planRow?.trialEndsAt ?? null;
  const plan = owner.packageId ? await getPackagePlan(owner.packageId) : null;
  return {
    entitlements: resolveEntitlements(owner, plan),
    accessUntil,
    accessExpired: isTrialExpired({ role: "doctor", trialEndsAt: accessUntil }),
    staffSeatsUsed: staffCount,
    payments,
  };
}

/** Everything the doctor settings "Plan" card renders. */
export async function getPracticePlanSummary(
  viewer: { id: number; role: string },
  doctorId: number
): Promise<PracticePlanSummary> {
  return summarizePlan({
    anchorDoctorId: doctorId,
    seatDoctorIds: [doctorId],
    paymentUserId: viewer.role === "doctor" ? viewer.id : doctorId,
  });
}

/**
 * The same summary for a business owner: the plan is the practice anchor
 * doctor's (the same `scope.doctorIds[0]` anchor `requireWriteScope` and the
 * checkout target use), while seats count across EVERY doctor of the
 * business — an owner sees the seats their whole business occupies, not just
 * one clinic's.
 */
export async function getBusinessPlanSummary(
  viewer: { id: number; role: string },
  doctorIds: number[]
): Promise<PracticePlanSummary> {
  const ids = [...new Set(doctorIds)].filter((id) => Number.isInteger(id) && id > 0);
  return summarizePlan({
    anchorDoctorId: ids[0],
    seatDoctorIds: ids,
    paymentUserId: ids[0],
  });
}

/**
 * Admin-tier plan gate (audit V3).
 *
 * The plan governing the /admin tier lives on the ANCHOR doctor's row —
 * `scope.doctorIds[0]`, the same row the owner's purchase credits
 * (lib/packages/buyers.ts) and the same convention `requireWriteScope` uses
 * for its anchor. An admin/manager user never carries `trial_ends_at`
 * themselves, so `isTrialExpired(user)` is structurally false for them; the
 * expiry that matters is the practice anchor's. An empty id list means
 * "nothing to gate" (scope emptiness is each caller's own concern).
 */
export async function isPracticeAccessExpired(doctorIds: number[]): Promise<boolean> {
  const anchor = doctorIds[0];
  if (!anchor || !Number.isInteger(anchor) || anchor <= 0) return false;
  const [row] = await db
    .select({ trialEndsAt: users.trialEndsAt })
    .from(users)
    .where(and(eq(users.id, anchor), eq(users.role, "doctor")))
    .limit(1);
  return isTrialExpired({ role: "doctor", trialEndsAt: row?.trialEndsAt ?? null });
}

// ── Live pricing page (packages audit) ──────────────────────────────────────

type PlanCardFeature = { name: string; included_monthly: boolean; included_yearly: boolean };

/**
 * Feature lines a pricing card renders: the module-backed gates reflect the
 * plan's actual entitlements; the operational modules are common to every
 * plan. Marketing-site deliverables (landing pages, GMB) are deliberately
 * omitted — they are not app features and gate nothing.
 */
function planCardFeatures(p: PackagePlan): PlanCardFeature[] {
  const yes = { included_monthly: true, included_yearly: true };
  return [
    { name: `${p.staffSeats} User${p.staffSeats === 1 ? "" : "s"}`, ...yes },
    { name: "OPD Management", ...yes },
    { name: "Staff Management", ...yes },
    { name: "Appointment Management", ...yes },
    { name: "Billing System Integrated", ...yes },
    { name: "Comprehensive Patient Record", ...yes },
    { name: "Digital Prescription", ...yes },
    { name: "Ledger Management", ...yes },
    { name: "Online/Offline Consultation", ...yes },
    { name: "Multi Clinic Management", ...yes },
    { name: "Multi Vendor for Lab Test", included_monthly: p.multiVendorLabTests, included_yearly: p.multiVendorLabTests },
    { name: "Role Management", included_monthly: p.roleManagement, included_yearly: p.roleManagement },
  ];
}

/**
 * The pricing page renders the DB catalog FIRST (what the super admin
 * curates at /super-admin/packages) and only falls back to the seeded
 * bootstrap plans when the table is empty — the CMS "pricing" section is no
 * longer the live source. Items are shaped for the shared Pricing card
 * component (amounts in rupees as the CMS stores them).
 */
export async function getPricingPageItems(): Promise<LandingItem[]> {
  const plans = await listActivePackages();
  return plans.map((p, i) => ({
    id: i + 1,
    sectionKey: "pricing",
    title: p.name,
    priceMonthly: String(Math.round(p.monthlyAmount / 100)),
    priceYearly: String(Math.round(p.yearlyAmount / 100)),
    priceOriginalYearly: String(Math.round((p.monthlyAmount * 12) / 100)),
    features: planCardFeatures(p),
    badge: p.badge ?? null,
    linkText: "Get Started",
    link: "#",
    order: i,
    isActive: true,
  })) as unknown as LandingItem[];
}
