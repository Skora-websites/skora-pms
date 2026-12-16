import { and, desc, eq, gte } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  billings,
  businesses,
  businessClinics,
  doctorClinics,
  ledgerTransactions,
  sosCases,
  users,
} from "@/lib/db/schema";
import { apiOk } from "@/app/api/mobile/_helpers";
import { requireApiUser } from "@/lib/auth/guard";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/earnings — the split-ledger summary (spec 10).
 *
 * One week of this doctor's bills, classified SOS vs OPD by the sos_cases
 * link, with the owner/doctor split applied live: the doctor's practice
 * business `commissionPercent` (the same rate the paid-path ledger writes),
 * so the cards can never disagree with `ledger_transactions`. Bills that
 * already have a ledger row use its recorded payout verbatim.
 *
 * Guarded with requireApiRole (role-only) — the same guard the SOS feed
 * uses — so a dispatched doctor's payout stays visible even while other
 * doctor modules are gated.
 */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "ledger", "list");
  if (!gate.ok) return denialResponse(gate);
  const doctorId = user.id;

  // The doctor's practice business → commission rate (0 when unlinked: the
  // doctor keeps the whole net, mirroring the ledger's rule).
  let commissionPercent = 0;
  const [biz] = await db
    .select({ commissionPercent: businesses.commissionPercent })
    .from(doctorClinics)
    .innerJoin(businessClinics, eq(businessClinics.clinicId, doctorClinics.id))
    .innerJoin(businesses, eq(businesses.id, businessClinics.businessId))
    .where(and(eq(doctorClinics.doctorId, doctorId), eq(doctorClinics.isActive, true), eq(businesses.isActive, true)))
    .limit(1);
  if (biz) commissionPercent = Number(biz.commissionPercent) || 0;

  const weekAgo = new Date();
  weekAgo.setDate(weekAgo.getDate() - 6);
  const weekStart = weekAgo.toISOString().slice(0, 10);

  const rows = await db
    .select({
      id: billings.id,
      totalAmount: billings.totalAmount,
      taxAmount: billings.taxAmount,
      status: billings.status,
      billDate: billings.billDate,
      patientName: users.name,
      sosRequestId: sosCases.sosRequestId,
      ledgerPayout: ledgerTransactions.doctorPayout,
      ledgerGross: ledgerTransactions.grossAmount,
      ledgerCommission: ledgerTransactions.commissionPercent,
    })
    .from(billings)
    .leftJoin(users, eq(users.id, billings.patientId))
    .leftJoin(sosCases, eq(sosCases.billingId, billings.id))
    .leftJoin(ledgerTransactions, eq(ledgerTransactions.billingId, billings.id))
    .where(and(eq(billings.doctorId, doctorId), gte(billings.billDate, weekStart)))
    .orderBy(desc(billings.id))
    .limit(200);

  const round2 = (n: number) => Math.round(n * 100) / 100;
  const split = (gross: number, tax: number, ledgerPayout: string | null, ledgerPct: string | null) => {
    const net = round2(Math.max(0, gross - tax));
    if (ledgerPayout != null) {
      return { platform: round2(net - Number(ledgerPayout)), doctor: Number(ledgerPayout) };
    }
    const pct = ledgerPct != null ? Number(ledgerPct) : commissionPercent;
    const platform = round2((net * pct) / 100);
    return { platform, doctor: round2(net - platform) };
  };

  const buckets = {
    opd: { count: 0, gross: 0, platform: 0, net: 0 },
    sos: { count: 0, gross: 0, platform: 0, net: 0 },
  };
  const recent: Array<{
    id: number;
    type: "OPD" | "SOS";
    patient: string;
    date: string | null;
    gross: number;
    payout: number;
    settled: boolean;
  }> = [];

  for (const r of rows) {
    const gross = Number(r.totalAmount) || 0;
    const tax = Number(r.taxAmount) || 0;
    const isSos = r.sosRequestId != null;
    const { platform, doctor } = split(gross, tax, r.ledgerPayout, r.ledgerCommission);
    const bucket = isSos ? buckets.sos : buckets.opd;
    bucket.count += 1;
    bucket.gross = round2(bucket.gross + gross);
    bucket.platform = round2(bucket.platform + platform);
    bucket.net = round2(bucket.net + doctor);
    if (recent.length < 8) {
      recent.push({
        id: r.id,
        type: isSos ? "SOS" : "OPD",
        patient: r.patientName ?? "Patient",
        date: r.billDate,
        gross,
        payout: doctor,
        settled: r.status === "paid",
      });
    }
  }

  const netTotal = round2(buckets.opd.net + buckets.sos.net);

  return apiOk({
    weekStart,
    commissionPercent,
    netTotal,
    opd: { ...buckets.opd, commissionPercent },
    sos: { ...buckets.sos, commissionPercent },
    recent,
  });
}
