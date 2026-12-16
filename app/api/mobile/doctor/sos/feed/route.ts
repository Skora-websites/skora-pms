import { and, desc, eq, gt, inArray, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { sosOffers, sosRequests, users, sosCases, billings } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { maskPatient } from "@/lib/dispatch/geo";
import { computeSosFare, getSosSettingsForClinic } from "@/lib/dispatch/settings";
import { SOS_TTL_MIN } from "@/lib/config";
import { apiError, apiOk } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/sos/feed — the doctor's emergency feed.
 *
 * The mobile mirror of the web's `GET /api/doctor/sos/status`, which a
 * native client cannot call: that tree answers a bare (non-enveloped) body
 * behind the web's own guard. Same payload, same rules — one envelope
 * difference, and the doctor's ids come from `resolveDoctorId` exactly as
 * the web route resolves them.
 *
 * Two buckets, exactly as the web's:
 * - `offers` — pending broadcasts offered to THIS doctor, patient identity
 *   masked until the case is accepted;
 * - `active` — the doctor's own accepted case with its live state (ETA,
 *   arrival, identity verification).
 *
 * Polling is the doctor's channel only while the app is foregrounded; a
 * backgrounded app receives nothing, which is why native push (plan §2.6)
 * and not this feed is what wakes a doctor.
 */
export async function GET() {
  const user = await requireApiUser();
  if (user instanceof Response) {
    return apiError(user.status === 401 ? "Unauthorized" : "Forbidden", user.status);
  }
  const gate = await authorizeFloor(user, "sos", "list");
  if (!gate.ok) return denialResponse(gate);
  const doctorId = user.id;

  // The TTL bound — a broadcast older than this is already expired, so a
  // stale offer must not keep ringing in the feed.
  const ttlCutoff = new Date(Date.now() - SOS_TTL_MIN * 60_000);

  const rows = await db
    .select({
      id: sosOffers.id,
      requestId: sosOffers.sosRequestId,
      offerDistanceKm: sosOffers.distanceKm,
      offerClinicId: sosOffers.clinicId,
      offerStatus: sosOffers.status,
      complaint: sosRequests.complaint,
      patientName: users.name,
      createdAt: sosRequests.createdAt,
      areaAddress: sosRequests.areaAddress,
      // Case-level state — only populated once this doctor accepted.
      caseDistanceKm: sosCases.distanceKm,
      etaMinutes: sosCases.etaMinutes,
      arrivedAt: sosCases.arrivedAt,
      otpVerifiedAt: sosCases.otpVerifiedAt,
    })
    .from(sosOffers)
    .innerJoin(sosRequests, eq(sosRequests.id, sosOffers.sosRequestId))
    .innerJoin(users, eq(users.id, sosRequests.patientId))
    .leftJoin(sosCases, and(eq(sosCases.sosRequestId, sosOffers.sosRequestId), eq(sosCases.doctorId, doctorId)))
    .where(
      and(
        eq(sosOffers.doctorId, doctorId),
        // Pending broadcasts (with the TTL bound) OR this doctor's own
        // accepted case — both need to survive a poll/refresh.
        gt(sosRequests.createdAt, ttlCutoff)
      )
    )
    .orderBy(desc(sosRequests.createdAt));

  // Net payout per offer: the offering doctor's clinic → business
  // sos_settings drive the fare (base + distance × perKm, surge-aware,
  // min floored) — the same math billSosCase applies at completion, so the
  // number on the alert can never drift from the bill.
  const settingsCache = new Map<string, Awaited<ReturnType<typeof getSosSettingsForClinic>>>();
  const payoutFor = async (clinicId: number | null, distanceKm: number | null): Promise<number> => {
    const key = String(clinicId ?? "none");
    let s = settingsCache.get(key);
    if (!s) {
      s = await getSosSettingsForClinic(clinicId);
      settingsCache.set(key, s);
    }
    return computeSosFare(Number(distanceKm ?? 0), s);
  };

  const broadcast = rows.filter((r) => r.offerStatus === "broadcast");
  const offers = [];
  for (const r of broadcast) {
    offers.push({
      requestId: r.requestId,
      distanceKm: r.offerDistanceKm,
      complaint: r.complaint,
      patient: maskPatient(r.patientName),
      area: r.areaAddress,
      createdAt: r.createdAt,
      // Real remaining window — the SAME clock the ttlCutoff above uses to
      // drop stale offers, so the app's countdown matches when the offer
      // actually leaves the feed instead of a hardcoded app-side number.
      expiresInS: Math.max(0, Math.round((r.createdAt.getTime() - ttlCutoff.getTime()) / 1000)),
      payout: await payoutFor(r.offerClinicId ?? null, r.offerDistanceKm == null ? null : Number(r.offerDistanceKm)),
    });
  }

  const active = rows
    .filter((r) => r.offerStatus === "accepted")
    .map((r) => ({
      requestId: r.requestId,
      distanceKm: r.caseDistanceKm,
      etaMinutes: r.etaMinutes,
      arrivedAt: r.arrivedAt,
      otpVerifiedAt: r.otpVerifiedAt,
      patient: maskPatient(r.patientName),
      complaint: r.complaint,
      area: r.areaAddress,
    }));

  // Today's SOS earnings for this doctor — the sum of the bills the
  // completed SOS cases produced today. Drives the duty card's
  // "SOS: ₹X today" line instead of a hardcoded figure.
  let sosEarningsToday = 0;
  try {
    const [earnRow] = await db
      .select({ total: sql<string>`coalesce(sum(${billings.totalAmount}), 0)` })
      .from(sosCases)
      .innerJoin(billings, eq(sosCases.billingId, billings.id))
      .where(
        and(
          eq(sosCases.doctorId, doctorId),
          sql`date(${billings.billDate}) = curdate()`
        )
      );
    sosEarningsToday = Number(earnRow?.total ?? 0);
  } catch {
    // A stats read failure must never break the dispatch feed.
    sosEarningsToday = 0;
  }

  // Recently closed offers for this doctor — why an alert vanished from the
  // feed instead of it just disappearing. Only two unambiguous cases: the
  // winner's claim flipped this doctor's offer to `declined` on an accepted
  // request, or the offer expired with the request. (A self-decline while the
  // request is still pending is the doctor's own action — not news. Released
  // claims delete their offers; those reach the doctor via notification.)
  const closedCutoff = new Date(Date.now() - 3 * 60_000);
  const closedRows = await db
    .select({
      requestId: sosOffers.sosRequestId,
      offerStatus: sosOffers.status,
      respondedAt: sosOffers.respondedAt,
      complaint: sosRequests.complaint,
      requestStatus: sosRequests.status,
    })
    .from(sosOffers)
    .innerJoin(sosRequests, eq(sosRequests.id, sosOffers.sosRequestId))
    .where(
      and(
        eq(sosOffers.doctorId, doctorId),
        inArray(sosOffers.status, ["declined", "expired"]),
        gt(sosOffers.respondedAt, closedCutoff)
      )
    )
    .orderBy(desc(sosOffers.respondedAt))
    .limit(3);
  const recentlyClosed = closedRows
    .map((r) => ({
      requestId: r.requestId,
      complaint: r.complaint,
      respondedAt: r.respondedAt,
      reason:
        r.offerStatus === "expired"
          ? "expired"
          : r.requestStatus === "accepted"
            ? "claimed"
            : null,
    }))
    .filter((r) => r.reason !== null);

  return apiOk({ offers, active, sosEarningsToday, recentlyClosed });
}
