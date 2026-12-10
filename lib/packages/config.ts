/**
 * Package catalog — PURE module (no DB import), shared by the guard call
 * sites and the tests.
 *
 * The DB `packages` table (migration 0050) is the source of truth, read by
 * `lib/packages/catalog.ts`; this file holds the shape, the BOOTSTRAP
 * catalog that seeds the migration and serves as the fail-open fallback,
 * and the row→plan mapper.
 *
 * `staffSeats` / `roleManagement` / `multiVendorLabTests` are the entitlements
 * the app actually enforces (see lib/packages/entitlements.ts) — the
 * per-plan differentiators that map to real modules. Marketing-site
 * deliverables ("GMB Optimization", landing pages) are advertised on the
 * pricing page but deliberately NOT gated.
 */

import type { packages } from "@/lib/db/schema";

export type PackagePeriod = "monthly" | "yearly";

export type PackagePlan = {
  id: string;
  name: string;
  /** Duration added per purchase, in days. */
  monthlyDays: number;
  yearlyDays: number;
  monthlyAmount: number; // paise
  yearlyAmount: number; // paise
  /** Practice staff accounts (receptionists etc.) the owner may create. */
  staffSeats: number;
  /** Custom roles + staff permission management. */
  roleManagement: boolean;
  /** Lab-vendor management (multi-vendor lab test bookings). */
  multiVendorLabTests: boolean;
  description?: string | null;
  badge?: string | null;
};

/** The three plans migration 0050 seeds — also the fallback catalog. */
export const PACKAGE_PLANS: PackagePlan[] = [
  {
    id: "package-1",
    name: "Package 1",
    monthlyDays: 30,
    yearlyDays: 365,
    monthlyAmount: 79900,
    yearlyAmount: 799000,
    staffSeats: 1,
    roleManagement: false,
    multiVendorLabTests: false,
  },
  {
    id: "package-2",
    name: "Package 2",
    monthlyDays: 30,
    yearlyDays: 365,
    monthlyAmount: 129900,
    yearlyAmount: 1299000,
    staffSeats: 3,
    roleManagement: true,
    multiVendorLabTests: true,
  },
  {
    id: "package-3",
    name: "Package 3",
    monthlyDays: 30,
    yearlyDays: 365,
    monthlyAmount: 249900,
    yearlyAmount: 2499000,
    staffSeats: 5,
    roleManagement: true,
    multiVendorLabTests: true,
  },
];

/** Plan lengths are fixed billing periods — only price/seats/features vary. */
export const MONTHLY_DAYS = 30;
export const YEARLY_DAYS = 365;

type PackageRow = typeof packages.$inferSelect;

/** Pure row→plan mapper shared by the catalog reader and its tests. */
export function planFromRow(row: PackageRow): PackagePlan {
  return {
    id: row.id,
    name: row.name,
    monthlyDays: MONTHLY_DAYS,
    yearlyDays: YEARLY_DAYS,
    monthlyAmount: row.monthlyAmount,
    yearlyAmount: row.yearlyAmount,
    staffSeats: row.staffSeats,
    roleManagement: row.roleManagement,
    multiVendorLabTests: row.multiVendorLabTests,
    description: row.description,
    badge: row.badge,
  };
}

/** Fail-open fallback: an unknown id resolves against the bootstrap list. */
export function fallbackPlanFor(packageId: string): PackagePlan | null {
  return PACKAGE_PLANS.find((p) => p.id === packageId) ?? null;
}

/** Pure pricing resolution for a plan/period pair. */
export function pricingForPlan(
  plan: PackagePlan,
  period: PackagePeriod
): { plan: PackagePlan; amount: number; days: number } {
  return period === "yearly"
    ? { plan, amount: plan.yearlyAmount, days: plan.yearlyDays }
    : { plan, amount: plan.monthlyAmount, days: plan.monthlyDays };
}
