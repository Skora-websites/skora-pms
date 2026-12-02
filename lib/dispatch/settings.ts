import "server-only";

/**
 * Owner-editable SOS pricing (migration 0034, spec Flow 5, P1 item 6).
 *
 * The fare for a completed SOS is resolved from the ACCEPTING doctor's
 * clinic → business → `sos_settings` row. A business with no row bills at
 * the env defaults (`SOS_FARE` in lib/config.ts) — zero behaviour change on
 * deploy, and the owner edits their numbers in app/admin/settings.
 *
 * Surge: a manual owner-controlled multiplier (`surge_active` +
 * `surge_multiplier`, 1.00 = off). Automatic demand-based surge is future
 * work and deliberately not modeled here.
 */

import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { businessClinics, businesses, sosSettings } from "@/lib/db/schema";
import { SOS_FARE } from "@/lib/config";

export type SosSettings = {
  businessId: number | null;
  baseFare: number;
  perKm: number;
  minFare: number;
  surgeMultiplier: number;
  surgeActive: boolean;
};

/** Env-default pricing — what a business with no settings row gets. */
export function defaultSosSettings(): SosSettings {
  return {
    businessId: null,
    baseFare: SOS_FARE.baseFare,
    perKm: SOS_FARE.perKm,
    minFare: SOS_FARE.minFare,
    surgeMultiplier: 1,
    surgeActive: false,
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

/**
 * Fare for a distance under a settings row: (base + perKm × km) × surge,
 * floored at minFare. Mirrors the shape of the old inline math in
 * billSosCase so the switch is behaviour-preserving when surge is off and
 * the row holds the env defaults.
 */
export function computeSosFare(distanceKm: number, settings: SosSettings): number {
  const km = Number.isFinite(distanceKm) && distanceKm > 0 ? distanceKm : 0;
  const surge = settings.surgeActive ? Math.max(1, settings.surgeMultiplier) : 1;
  const raw = (settings.baseFare + km * settings.perKm) * surge;
  return round2(Math.max(settings.minFare, raw));
}

/**
 * Resolve pricing for a clinic (the accepting doctor's dispatch clinic).
 * Never throws — a settings read failure must not un-bill an emergency.
 */
export async function getSosSettingsForClinic(clinicId: number | null): Promise<SosSettings> {
  if (clinicId === null || !Number.isInteger(clinicId)) return defaultSosSettings();
  try {
    const [row] = await db
      .select({
        businessId: businesses.id,
        baseFare: sosSettings.baseFare,
        perKm: sosSettings.perKm,
        minFare: sosSettings.minFare,
        surgeMultiplier: sosSettings.surgeMultiplier,
        surgeActive: sosSettings.surgeActive,
      })
      .from(businessClinics)
      .innerJoin(businesses, eq(businessClinics.businessId, businesses.id))
      .leftJoin(
        sosSettings,
        and(eq(sosSettings.businessId, businesses.id), eq(businesses.isActive, true))
      )
      .where(and(eq(businessClinics.clinicId, clinicId), eq(businesses.isActive, true)))
      .limit(1);
    if (!row) return defaultSosSettings();
    const base = {
      businessId: row.businessId,
      baseFare: Number(row.baseFare ?? SOS_FARE.baseFare),
      perKm: Number(row.perKm ?? SOS_FARE.perKm),
      minFare: Number(row.minFare ?? SOS_FARE.minFare),
      surgeMultiplier: Number(row.surgeMultiplier ?? 1),
      surgeActive: row.surgeActive === true,
    };
    // A LEFT JOIN hit with no settings row yields null numeric columns —
    // fall back per-field rather than wholesale.
    if (row.baseFare === null) return { ...base, baseFare: SOS_FARE.baseFare, perKm: SOS_FARE.perKm, minFare: SOS_FARE.minFare, surgeMultiplier: 1, surgeActive: false };
    return base;
  } catch (err) {
    console.error("[sos-settings] read failed, using defaults:", err instanceof Error ? err.message : err);
    return defaultSosSettings();
  }
}

/**
 * Pricing rows for a set of businesses (admin settings page). Businesses
 * with no row come back with `isDefault: true` and the env-default numbers,
 * so the owner sees exactly what they'd be billed at today.
 */
export async function getSosSettingsForBusinesses(
  businessIds: number[]
): Promise<Map<number, SosSettings & { isDefault: boolean }>> {
  const map = new Map<number, SosSettings & { isDefault: boolean }>();
  if (businessIds.length === 0) return map;
  try {
    const rows = await db
      .select()
      .from(sosSettings)
      .where(inArray(sosSettings.businessId, businessIds));
    for (const id of businessIds) {
      const row = rows.find((r) => r.businessId === id);
      map.set(
        id,
        row
          ? {
              businessId: id,
              baseFare: Number(row.baseFare),
              perKm: Number(row.perKm),
              minFare: Number(row.minFare),
              surgeMultiplier: Number(row.surgeMultiplier),
              surgeActive: row.surgeActive === true,
              isDefault: false,
            }
          : { ...defaultSosSettings(), isDefault: true }
      );
    }
  } catch (err) {
    console.error("[sos-settings] bulk read failed, using defaults:", err instanceof Error ? err.message : err);
    for (const id of businessIds) map.set(id, { ...defaultSosSettings(), isDefault: true });
  }
  return map;
}
