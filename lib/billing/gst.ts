import "server-only";

import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";

/**
 * GST computation for invoices (migration 0033, remediation S7).
 *
 * MODEL — tax-INCLUSIVE, non-breaking:
 *   `total_amount` is what the patient actually pays. When gst_rate > 0 the
 *   tax is BACKED OUT of the total:
 *     taxable value = total / (1 + rate/100)
 *     tax           = total - taxable
 *   and split CGST/SGST equally (intra-state supply — a clinic billing in
 *   its own state, the only supply this system models today). The
 *   `igst_amount` column exists for future inter-state supply; it stays 0.
 *
 *   Healthcare consultation is GST-exempt in India → default rate 0, so
 *   existing bills and flows are untouched. The fields earn their keep on
 *   itemized/pharmacy/product lines where a rate IS chargeable.
 *
 * Rounding: taxable is rounded to 2dp FIRST, then tax = total - taxable, so
 * taxable + tax always re-sums to the exact total the patient paid. CGST and
 * SGST are each round2(tax / 2) — they can differ by one paisa from an even
 * split of an odd-paise tax, which is how real invoice engines behave.
 */

const round2 = (n: number): number => Math.round(n * 100) / 100;

export type GstBreakdown = {
  /** Taxable value backed out of the inclusive total (2dp). */
  taxableValue: number;
  /** Total tax = total − taxable (2dp). */
  taxAmount: number;
  cgst: number;
  sgst: number;
  igst: number;
};

export const MAX_GST_RATE = 28;

/**
 * Compute the GST breakdown for a tax-INCLUSIVE total.
 * A rate of 0 (GST-exempt healthcare, the default) zeroes everything.
 */
export function computeGst(totalAmount: number, gstRate: number): GstBreakdown {
  const total = Number.isFinite(totalAmount) ? Math.max(0, totalAmount) : 0;
  const rate = Number.isFinite(gstRate) ? Math.min(Math.max(0, gstRate), MAX_GST_RATE) : 0;
  if (rate <= 0 || total <= 0) {
    return { taxableValue: round2(total), taxAmount: 0, cgst: 0, sgst: 0, igst: 0 };
  }
  const taxableValue = round2(total / (1 + rate / 100));
  const taxAmount = round2(total - taxableValue);
  const cgst = round2(taxAmount / 2);
  const sgst = round2(taxAmount - cgst); // residual — CGST+SGST sum exactly
  return { taxableValue, taxAmount, cgst, sgst, igst: 0 };
}

/** GSTIN format sanity (15 chars: state code + PAN + entity code + 'Z' + checksum). */
export function isValidGstin(gstin: string): boolean {
  return /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][0-9A-Z]Z[0-9A-Z]$/.test(gstin.trim().toUpperCase());
}

/**
 * Resolve the seller GSTIN for a clinic — the business that owns it
 * (business_clinics is 1:1 on clinic_id). Returns null when the clinic has
 * no business or the business has no GSTIN on file (GST-exempt practice).
 */
export async function resolveSellerGstin(clinicId: number | null): Promise<string | null> {
  if (clinicId === null || !Number.isInteger(clinicId)) return null;
  const { businessClinics, businesses } = await import("@/lib/db/schema");
  const [row] = await db
    .select({ gstin: businesses.gstin })
    .from(businessClinics)
    .innerJoin(businesses, eq(businessClinics.businessId, businesses.id))
    .where(and(eq(businessClinics.clinicId, clinicId), eq(businesses.isActive, true)))
    .limit(1);
  return row?.gstin ?? null;
}
