/**
 * DB-backed package catalog reads — the async seam over the pure rules in
 * `config.ts`. Every read fails open to the bootstrap catalog: a paying
 * doctor must never be locked out because a row vanished or the DB hiccuped.
 */

import { asc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { packages } from "@/lib/db/schema";
import {
  fallbackPlanFor,
  planFromRow,
  pricingForPlan,
  type PackagePlan,
  type PackagePeriod,
} from "./config";

export type { PackagePeriod } from "./config";

/** Active plans for the live pricing page, curated order first. */
export async function listActivePackages(): Promise<PackagePlan[]> {
  try {
    const rows = await db
      .select()
      .from(packages)
      .where(eq(packages.isActive, true))
      .orderBy(asc(packages.sortOrder), asc(packages.monthlyAmount));
    if (rows.length === 0) {
      // Fresh install before migration 0050 — price off the bootstrap list.
      const { PACKAGE_PLANS } = await import("./config");
      return PACKAGE_PLANS;
    }
    return rows.map(planFromRow);
  } catch {
    const { PACKAGE_PLANS } = await import("./config");
    return PACKAGE_PLANS;
  }
}


/** One plan by id — DB row first, bootstrap fallback, else null. */
export async function getPackagePlan(packageId: string): Promise<PackagePlan | null> {
  if (packageId) {
    try {
      const [row] = await db.select().from(packages).where(eq(packages.id, packageId)).limit(1);
      if (row) return planFromRow(row);
    } catch {
      // fall through to the bootstrap list
    }
  }
  return fallbackPlanFor(packageId);
}

/** Resolves amount + duration days for a plan/period pair (null = unknown id). */
export async function getPackagePricing(
  packageId: string,
  period: PackagePeriod
): Promise<{ plan: PackagePlan; amount: number; days: number } | null> {
  const plan = await getPackagePlan(packageId);
  if (!plan) return null;
  return pricingForPlan(plan, period);
}
