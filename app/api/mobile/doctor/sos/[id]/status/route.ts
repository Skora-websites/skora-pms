import { db } from "@/lib/db";
import { sosCases, sosRequests, users, billings } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { requireMobileUser, apiError, apiOk } from "@/app/api/mobile/_helpers";
import { isExotelConfigured, maskPhone } from "@/lib/integrations/exotel";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/sos/{id}/status — the assigned doctor's live view of
 * the case (screen 8's poll). Mirrors the patient tracker's response shape so
 * the app's `SosStatus` contract holds, but scoped to the responding doctor:
 * the patient route 403s for doctor sessions (ownership check is
 * patient-only), which left screen 8 polling a dead endpoint and stuck on the
 * pre-arrival UI. Ownership here: the request must be accepted by this doctor.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "sos", "read");
  if (!gate.ok) return denialResponse(gate);

  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    return apiError("Invalid request.", 400);
  }

  const [req] = await db
    .select()
    .from(sosRequests)
    .where(eq(sosRequests.id, requestId))
    .limit(1);
  // IDOR-safe: an unassigned or other-doctor request looks like a miss.
  if (!req || req.acceptedBy !== user.id) {
    return apiError("Emergency request not found.", 404);
  }

  const [d] = await db
    .select({
      name: users.name,
      phone: users.phone,
      caseLatitude: sosCases.doctorLatitude,
      caseLongitude: sosCases.doctorLongitude,
      lastSeenAt: sosCases.doctorLastSeenAt,
      caseStatus: sosCases.status,
      etaMinutes: sosCases.etaMinutes,
      distanceKm: sosCases.distanceKm,
      arrivedAt: sosCases.arrivedAt,
      otpVerifiedAt: sosCases.otpVerifiedAt,
      rating: sosCases.rating,
      billingId: sosCases.billingId,
      totalAmount: billings.totalAmount,
    })
    .from(users)
    .leftJoin(sosCases, and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, user.id)))
    .leftJoin(billings, eq(billings.id, sosCases.billingId))
    .where(eq(users.id, req.acceptedBy))
    .limit(1);

  return apiOk({
    id: req.id,
    status: d?.caseStatus ?? req.status,
    complaint: req.complaint,
    areaAddress: req.areaAddress,
    createdAt: req.createdAt,
    patientLatitude: toNumberOrNull(req.latitude),
    patientLongitude: toNumberOrNull(req.longitude),
    doctor: d && {
      name: d.name,
      phone: maskPhone(d.phone),
      liveLatitude: toNumberOrNull(String(d.caseLatitude ?? "")),
      liveLongitude: toNumberOrNull(String(d.caseLongitude ?? "")),
      lastSeenAt: d.lastSeenAt ?? null,
      caseStatus: d.caseStatus ?? null,
    },
    etaMinutes: d?.etaMinutes ?? null,
    distanceKm: d?.distanceKm ?? null,
    arrivedAt: d?.arrivedAt ?? null,
    otpVerifiedAt: d?.otpVerifiedAt ?? null,
    rating: d?.rating ?? null,
    billingId: d?.billingId ?? null,
    fare: d?.totalAmount === null || d?.totalAmount === undefined ? null : Number(d.totalAmount),
    maskedCallAvailable: isExotelConfigured(),
  });
}

function toNumberOrNull(value: string | null): number | null {
  if (value == null || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
