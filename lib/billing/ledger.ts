import "server-only";

/**
 * Owner/doctor commission split ledger (spec Flow 5, remediation S3).
 *
 * Every bill that reaches `paid` must produce ONE `ledger_transactions` row:
 * how much of the net belongs to the doctor, how much to the business owner.
 * Until migration 0032 the money paths stopped at `billings` + `transactions`
 * and the split existed nowhere at rest.
 *
 * DESIGN RULES
 *  - IDEMPOTENT: UNIQUE(billing_id) + onConflictDoNothing. Every paid-path
 *    calls this freely; re-runs and races can never double-split.
 *  - NEVER THROWS at the payment path: a ledger failure must not un-pay a
 *    patient. Failures are logged loudly; a reconciliation sweep can backfill
 *    (the unique key makes backfill safe).
 *  - GST-aware: tax is collected on behalf of the government — commission
 *    applies to NET (gross − tax), not gross.
 *  - Residual payout: doctor_payout = net − owner_commission, so the money
 *    columns always sum exactly, whatever the paise rounding.
 *  - Rate snapshot: commission_percent is copied from
 *    `businesses.commission_percent` onto the row; later rate changes never
 *    rewrite history.
 */

import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  appointments,
  billings,
  businessClinics,
  businesses,
  doctorClinics,
  ledgerTransactions,
  sosCases,
} from "@/lib/db/schema";

/** MySQL duplicate-entry code — the race loser on the UNIQUE(billing_id). */
const ER_DUP_ENTRY = "ER_DUP_ENTRY";

const round2 = (n: number): number => Math.round(n * 100) / 100;

export type LedgerOutcome =
  | { kind: "recorded"; caseType: "OPD" | "SOS"; ownerCommission: number; doctorPayout: number }
  | { kind: "skipped"; reason: "not-paid" | "not-found" | "already-recorded" | "zero-net" }
  | { kind: "failed"; reason: string };

/**
 * Compute and persist the split for one bill. Safe to call from any
 * paid-transition path, any number of times.
 */
export async function recordLedgerSplit(billingId: number): Promise<LedgerOutcome> {
  try {
    const [bill] = await db
      .select({
        id: billings.id,
        doctorId: billings.doctorId,
        appointmentId: billings.appointmentId,
        totalAmount: billings.totalAmount,
        taxAmount: billings.taxAmount,
        status: billings.status,
      })
      .from(billings)
      .where(eq(billings.id, billingId))
      .limit(1);
    if (!bill) return { kind: "skipped", reason: "not-found" };
    if (bill.status !== "paid") return { kind: "skipped", reason: "not-paid" };

    // Case type: an SOS case linked to this bill makes it SOS; everything
    // else (appointment/consultation/test bill) is OPD.
    const [sosCase] = await db
      .select({ id: sosCases.id, clinicId: sosCases.clinicId })
      .from(sosCases)
      .where(eq(sosCases.billingId, billingId))
      .limit(1);
    const caseType: "OPD" | "SOS" = sosCase ? "SOS" : "OPD";

    // Clinic resolution: SOS cases carry the dispatching clinic; OPD bills
    // carry the appointment's clinic. Fallback: the doctor's first active
    // practice clinic (a doctor may bill without an appointment on file).
    let clinicId: number | null = sosCase?.clinicId ?? null;
    if (clinicId === null && caseType === "OPD" && bill.appointmentId) {
      const [appt] = await db
        .select({ clinicId: appointments.clinicId })
        .from(appointments)
        .where(eq(appointments.id, bill.appointmentId))
        .limit(1);
      clinicId = appt?.clinicId ?? null;
    }
    if (clinicId === null) {
      const [dc] = await db
        .select({ id: doctorClinics.id })
        .from(doctorClinics)
        .where(and(eq(doctorClinics.doctorId, bill.doctorId), eq(doctorClinics.isActive, true)))
        .limit(1);
      clinicId = dc?.id ?? null;
    }

    // Business + commission rate. No business link → commission 0 and the
    // doctor keeps the whole net; the row is still written so the trail is
    // complete and a later link can be settled manually.
    let businessId: number | null = null;
    let commissionPercent = 0;
    if (clinicId !== null) {
      const [row] = await db
        .select({ id: businesses.id, commissionPercent: businesses.commissionPercent })
        .from(businessClinics)
        .innerJoin(businesses, eq(businessClinics.businessId, businesses.id))
        .where(and(eq(businessClinics.clinicId, clinicId), eq(businesses.isActive, true)))
        .limit(1);
      if (row) {
        businessId = row.id;
        commissionPercent = Number(row.commissionPercent) || 0;
      }
    }

    const gross = Number(bill.totalAmount) || 0;
    const tax = Number(bill.taxAmount) || 0;
    const net = round2(Math.max(0, gross - tax));
    const ownerCommission = round2((net * commissionPercent) / 100);
    const doctorPayout = round2(net - ownerCommission);

    // Idempotency: pre-check, then insert; the UNIQUE(billing_id) is the
    // real guard — a concurrent double-split loses the race to the key and
    // surfaces as ER_DUP_ENTRY, which we treat as "already recorded".
    // (Drizzle's MySQL insert has no onConflictDoNothing — that is the
    // Postgres API.)
    const [existing] = await db
      .select({ id: ledgerTransactions.id })
      .from(ledgerTransactions)
      .where(eq(ledgerTransactions.billingId, billingId))
      .limit(1);
    if (existing) return { kind: "skipped", reason: "already-recorded" };

    try {
      await db.insert(ledgerTransactions).values({
        billingId,
        caseType,
        businessId,
        clinicId,
        doctorId: bill.doctorId,
        grossAmount: gross.toFixed(2),
        taxAmount: tax.toFixed(2),
        netAmount: net.toFixed(2),
        commissionPercent: commissionPercent.toFixed(2),
        ownerCommission: ownerCommission.toFixed(2),
        doctorPayout: doctorPayout.toFixed(2),
        status: "PENDING",
        createdAt: new Date(),
      });
    } catch (insertErr) {
      if (
        typeof insertErr === "object" &&
        insertErr !== null &&
        (insertErr as { code?: string }).code === ER_DUP_ENTRY
      ) {
        return { kind: "skipped", reason: "already-recorded" };
      }
      throw insertErr;
    }
    return { kind: "recorded", caseType, ownerCommission, doctorPayout };
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`[ledger] split failed for bill ${billingId}:`, reason);
    return { kind: "failed", reason };
  }
}

/**
 * Mark a bill's ledger row REVERSED (refund path). Idempotent and quiet:
 * a bill with no ledger row (never paid) is a no-op.
 */
export async function reverseLedgerForBill(billingId: number): Promise<boolean> {
  try {
    const updated = await db
      .update(ledgerTransactions)
      .set({ status: "REVERSED", updatedAt: new Date() })
      .where(and(eq(ledgerTransactions.billingId, billingId), eq(ledgerTransactions.status, "PENDING")));
    return updated[0].affectedRows === 1;
  } catch (err) {
    console.error(`[ledger] reverse failed for bill ${billingId}:`, err instanceof Error ? err.message : err);
    return false;
  }
}
