"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import crypto from "node:crypto";
import { and, desc, eq, gt, inArray, lt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import {
  sosRequests,
  sosOffers,
  sosCases,
  users,
  billings,
  billingTypes,
  doctorClinics,
} from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth/user";
import { authRateLimit } from "@/lib/security/rate-limit";
import { auditLog } from "@/lib/security/audit-log";
import { createMaskedCall, maskPhone } from "@/lib/integrations/exotel";
import { notifyUser } from "@/lib/notifications";
import { sendNativePushToUser } from "@/lib/push/native";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";
import {
  SOS_LOCATION_PING_INTERVAL_S,
  SOS_REQUIRE_NATIVE_PLATFORM,
  type SosClientPlatform,
} from "@/lib/config";
import { evaluateDeviceTrust } from "@/lib/auth/device-trust";
import { generateBillNumber } from "@/lib/utils";
import { nowUtc } from "@/lib/utils/now";
import { SosClaimLostError } from "./errors";
import { findNearbyOnDutyDoctors, haversineKm, maskPatient, resolveDoctorId, SOS_TTL_MIN } from "./geo";
import { reverseGeocodeArea } from "@/lib/routing/olamaps";
import { computeSosFare, getSosSettingsForClinic } from "./settings";
import { estimateEtaMinutes } from "./eta";
import { broadcastToMany, broadcastToPatient, announceSosToDoctors } from "./hub";
import { expireStalePendingRequest } from "./expiry";

const sosSchema = z.object({
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
  radiusKm: z.coerce.number().int().min(1).max(50).default(10),
  // FormData.get returns null for missing keys — accept null/empty/absent.
  complaint: z.string().trim().max(500).optional().or(z.literal("")).or(z.null()),
  notes: z.string().trim().max(2000).optional().or(z.literal("")).or(z.null()),
});

/**
 * Parse a stored latitude/longitude (Drizzle returns these as `string | null`
 * from varchar columns).
 *
 * Returns null for null, empty and non-numeric input. `Number()` alone is not
 * enough: `Number(null)` and `Number("")` are both `0`, which satisfies
 * `Number.isFinite` and silently turns a missing coordinate into (0, 0) —
 * billing a patient the haversine distance from the Gulf of Guinea.
 */
function parseCoord(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

export type SosActionResult = {
  error: string | null;
  requestId?: number;
  /** Plaintext arrival code — returned to the doctor's panel only, never persisted. */
  otp?: string;
  etaMinutes?: number;
  /**
   * True when a location ping arrived faster than SOS_LOCATION_PING_INTERVAL_S
   * and was coalesced: the answer (current ETA) is valid, the row was not
   * rewritten. Clients use it to back off; the tracker is unaffected.
   */
  throttled?: boolean;
  /** Which distance the ETA was based on — surfaced so the UI can label it. */
  etaBasis?: "road" | "straight-line";
};

async function requirePatient() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "patient") redirect("/patient");
  return user;
}

async function requireDoctor() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  // Doctor tier only (audit H12). Receptionists previously passed here and
  // were then resolved to the practice OWNER's doctor id, which let a
  // front-desk account accept the owner's emergency case and read the
  // patient's PHI through the dispatch panel.
  if (user.role !== "doctor") redirect("/doctor");
  return user;
}

/**
 * Invariant B (spec audit 2026-12): read the triggering client's platform
 * from the `X-Client-Platform` header the native shells send. Works in both
 * server-action and route-handler contexts. Returns null for browsers that
 * send nothing (or a value outside ios|android) — the row records NULL and
 * strict mode (SOS_REQUIRE_NATIVE_PLATFORM) rejects the trigger entirely.
 */
async function sosClientPlatform(): Promise<SosClientPlatform | null> {
  const raw = (await headers()).get("x-client-platform")?.trim().toLowerCase();
  if (raw === "ios" || raw === "android") return raw;
  return null;
}

/**
 * Device attestation (remediation S2): the `X-Device-ID` header the native
 * shells send alongside `X-Client-Platform`. Sanitized to a bounded,
 * header-safe string — the column is VARCHAR(128) and this value lands in
 * audit metadata, so it never exceeds either. Returns null for browsers
 * (which send nothing) and for absurd values.
 */
async function sosDeviceId(): Promise<string | null> {
  const raw = (await headers()).get("x-device-id")?.trim();
  if (!raw) return null;
  // Keep it opaque and bounded: printable, no control chars, ≤128 chars.
  const safe = raw.replace(/[^\x20-\x7e]/g, "").slice(0, 128);
  return safe.length > 0 ? safe : null;
}

/**
 * Patient triggers an SOS → inserts pending request → finds nearby on-duty
 * doctors → creates offers → broadcasts live (SSE) + in-app notification.
 * (In-app notification ONLY — WhatsApp intentionally not used per product.)
 */
export async function triggerSos(
  _prev: SosActionResult,
  formData: FormData
): Promise<SosActionResult> {
  const user = await requirePatient();
  // Invariant B: the emergency feature is mobile-app-only. The web UI gates
  // this behind the Capacitor bridge (components/emergency/app-only-notice),
  // but a server action is directly POSTable, so the API layer enforces it.
  //
  // Device trust (specs/device-trust; design D7): the decision now comes
  // from the server-validated device record — a registered+attested device
  // passes WITHOUT asserting any header; the X-Client-Platform/X-Device-ID
  // headers are lookup keys and diagnostics, never the security decision.
  // DEVICE_TRUST_MODE is the compatibility policy: `audit` (default) keeps
  // unattested/sideloaded installs fully operational (downgrades logged),
  // `strict` refuses them here, `off` behaves exactly as before.
  const trust = await evaluateDeviceTrust(user.id);
  if (!trust.trustElevated) {
    return { error: "Emergency SOS requires the verified SkoraCare mobile app." };
  }
  const sourcePlatform = trust.headerPlatform ?? (trust.registration?.platform as SosClientPlatform | undefined) ?? null;
  const sourceDeviceId = trust.headerDeviceId ?? trust.registration?.deviceId ?? null;
  if (SOS_REQUIRE_NATIVE_PLATFORM && (!sourcePlatform || !sourceDeviceId)) {
    return { error: "Emergency SOS is only available in the SkoraCare mobile app." };
  }
  const parsed = sosSchema.safeParse({
    latitude: formData.get("latitude"),
    longitude: formData.get("longitude"),
    radiusKm: formData.get("radius_km") ?? "10",
    complaint: formData.get("complaint"),
    notes: formData.get("notes"),
  });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid input." };

  const { allowed } = await authRateLimit.emergency(user.id);
  if (!allowed) return { error: "Too many SOS requests. Please wait a minute." };

  // Server-side re-trigger guard: if the patient already has an active
  // (pending) request, reject instead of stacking a second one. Stale
  // pending requests past the TTL are expired first so the guard can't
  // permanently lock the patient out after a dead poll.
  const [active] = await db
    .select({ id: sosRequests.id, createdAt: sosRequests.createdAt })
    .from(sosRequests)
    .where(and(eq(sosRequests.patientId, user.id), eq(sosRequests.status, "pending")))
    .orderBy(desc(sosRequests.createdAt))
    .limit(1);
  if (active) {
    const expired = await expireStalePendingRequest(active.id);
    if (!expired) {
      return {
        error: "You already have an active SOS request. Cancel it before triggering a new one.",
      };
    }
  }

  const lat = parsed.data.latitude;
  const lng = parsed.data.longitude;

  const [req] = await db
    .insert(sosRequests)
    .values({
      patientId: user.id,
      status: "pending",
      latitude: String(lat),
      longitude: String(lng),
      radiusKm: parsed.data.radiusKm,
      sourcePlatform,
      sourceDeviceId,
      complaint: parsed.data.complaint || null,
      patientNotes: parsed.data.notes || null,
      // JS clock (UTC wall), matching every cutoff comparison — the DB
      // session clock runs 5.5 h ahead, which silently disabled the TTL
      // expiry comparisons against defaulted created_at.
      createdAt: new Date(),
    })
    .$returningId();
  const requestId = Number(req.id);

  const nearby = await findNearbyOnDutyDoctors(lat, lng, parsed.data.radiusKm);

  if (nearby.length === 0) {
    // No on-duty doctor within radius → expire the request so the patient
    // sees "no doctor available" rather than waiting forever.
    await db
      .update(sosRequests)
      .set({ status: "expired", updatedAt: new Date() })
      .where(eq(sosRequests.id, requestId));
    broadcastToPatient(user.id, { type: "sos:status", requestId, status: "expired" });
    return { error: null, requestId };
  }

  for (const doc of nearby) {
    await db
      .insert(sosOffers)
      .values({
        sosRequestId: requestId,
        doctorId: doc.doctorId,
        clinicId: doc.clinicId,
        distanceKm: String(doc.distanceKm),
        status: "broadcast",
      })
      .catch(() => undefined); // UNIQUE(sos_request_id, doctor_id) — idempotent
  }

  await announceSosToDoctors(
    nearby.map((d) => d.doctorId),
    {
      requestId,
      distanceKm: nearby[0].distanceKm,
      complaint: parsed.data.complaint || null,
      patient: maskPatient(user.name),
    }
  );

  // Reverse-geocode the patient's coordinates into a short area address so
  // the doctor sees WHERE the emergency is on the offer card / alert screen
  // ("0.9 km" alone is not an accept decision). Strictly AFTER the announce
  // above — this must never delay the emergency fan-out; the doctors' 5s
  // feed poll and the alert-screen status fetch pick it up a moment later.
  // Best-effort: on failure the column stays NULL and the UI falls back to
  // "patient's location".
  try {
    const area = await reverseGeocodeArea(lat, lng);
    if (area) {
      await db
        .update(sosRequests)
        .set({ areaAddress: area, updatedAt: new Date() })
        .where(eq(sosRequests.id, requestId));
    }
  } catch {
    /* address is a nice-to-have — never fail the trigger over it */
  }

  void auditLog({
    userId: user.id,
    action: "sos_triggered",
    metadata: {
      requestId,
      nearbyDoctors: nearby.length,
      sourcePlatform,
      sourceDeviceId,
    },
  });

  revalidatePath("/patient/emergency");
  return { error: null, requestId };
}

/**
 * Doctor accepts an SOS — ATOMIC claim. Only the first doctor whose
 * conditional UPDATE matches a still-pending request wins; everyone else
 * gets a friendly "already taken" error.
 */
export async function acceptSos(requestId: number): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);

  // Doctor must have been offered this request (ownership + offer check).
  // The clinic join supplies the doctor's departure point for distance/ETA
  // (null clinic — the doctor-GPS fallback entry — resolves below).
  const [offer] = await db
    .select({
      offer: sosOffers,
      clinicLatitude: doctorClinics.latitude,
      clinicLongitude: doctorClinics.longitude,
    })
    .from(sosOffers)
    .leftJoin(doctorClinics, eq(doctorClinics.id, sosOffers.clinicId))
    .where(and(eq(sosOffers.sosRequestId, requestId), eq(sosOffers.doctorId, doctorId)))
    .limit(1);
  if (!offer) return { error: "This emergency request is not assigned to you." };
  if (offer.offer.status !== "broadcast") {
    return { error: "This emergency request is no longer available." };
  }

  const [req] = await db
    .select()
    .from(sosRequests)
    .where(eq(sosRequests.id, requestId))
    .limit(1);
  if (!req) return { error: "Emergency request not found." };

  // Business TTL: stale pending requests are expired inline (guarded on
  // status='pending' so a concurrent cancel/accept always wins).
  const expired = await expireStalePendingRequest(requestId);
  if (expired) return { error: "This emergency request has expired." };

  // ── Arrival identity + fare basis (computed BEFORE the write transaction —
  // these are reads + pure math; the transaction below stays short) ──
  // Departure point: the offered clinic when it has coordinates, otherwise the
  // doctor's own GPS (the mobile-fallback offer carries no clinic).
  //
  // Number(null) is 0, which passes Number.isFinite — a missing coordinate
  // would silently become (0,0) and bill the patient for the distance from
  // the Gulf of Guinea. parseCoord rejects null/empty/non-numeric instead.
  const originLat = parseCoord(offer.clinicLatitude);
  const originLng = parseCoord(offer.clinicLongitude);

  const [origin] =
    originLat === null || originLng === null
      ? await db
          .select({ latitude: users.latitude, longitude: users.longitude })
          .from(users)
          .where(eq(users.id, doctorId))
          .limit(1)
      : [null];
  const startLat = originLat ?? parseCoord(origin?.latitude);
  const startLng = originLng ?? parseCoord(origin?.longitude);

  // The plaintext code is returned to the doctor's panel and never stored;
  // only the sha256 digest lands on the row the patient can also read.
  const otp = String(crypto.randomInt(100000, 999999));
  let distanceKm: number | null = null;
  let etaMinutes: number | null = null;
  const patientLat = parseCoord(req.latitude);
  const patientLng = parseCoord(req.longitude);
  if (startLat !== null && startLng !== null && patientLat !== null && patientLng !== null) {
    distanceKm = haversineKm(startLat, startLng, patientLat, patientLng);
    // 30 km/h city average → minutes; at least 1 so the UI never shows 0.
    etaMinutes = Math.max(1, Math.round((distanceKm / 30) * 60));
  }

  // ── TRANSACTION-SAFE CLAIM (specs/db-integrity) ──
  // Claim + winner offer + losing offers + case row commit ATOMICALLY: a
  // failure anywhere leaves zero rows (no claimed request with no case — the
  // state a patient tracker can never recover from). The claim keeps its
  // ATOMIC conditional-update semantics inside the transaction, so two
  // concurrent accepting doctors still produce exactly one winner.
  try {
    await db.transaction(async (tx) => {
      const claimed = await tx
        .update(sosRequests)
        .set({ status: "accepted", acceptedBy: doctorId, acceptedAt: nowUtc(), updatedAt: nowUtc() })
        .where(and(eq(sosRequests.id, requestId), eq(sosRequests.status, "pending")));
      if (claimed[0].affectedRows !== 1) {
        // Roll the whole transaction back — zero rows written.
        throw new SosClaimLostError();
      }

      // Winner offer → accepted; all OTHER offers → declined.
      await tx
        .update(sosOffers)
        .set({ status: "accepted", respondedAt: nowUtc() })
        .where(eq(sosOffers.id, offer.offer.id));
      await tx
        .update(sosOffers)
        .set({ status: "declined", respondedAt: nowUtc() })
        .where(and(eq(sosOffers.sosRequestId, requestId), ne(sosOffers.doctorId, doctorId)));

    // Create the emergency case record, complete on first write (the OTP and
    // distance columns used to land in a second, non-transactional update).
    await tx.insert(sosCases).values({
      sosRequestId: requestId,
      patientId: req.patientId,
      doctorId,
      clinicId: offer.offer.clinicId,
      patientSymptoms: req.complaint ?? null,
      notes: req.patientNotes ?? null,
      status: "open",
      patientOtp: crypto.createHash("sha256").update(otp).digest("hex"),
      // Encrypted-at-rest plaintext (migration 0053): the patient status route
      // serves it to the request owner so the patient can read the code out at
      // the door. The digest above keeps the verify path unchanged.
      patientOtpEncrypted: encryptSecret(otp),
      distanceKm: distanceKm === null ? null : String(distanceKm),
      etaMinutes: etaMinutes,
      // Stamp the clock in JS, not the DB default: mysql2 writes JS Dates as
      // UTC wall-clock while the DB session clock (CURRENT_TIMESTAMP) runs at
      // local IST — a defaulted accepted_at lands ~5.5 h in the future and the
      // unresponsive-claim release window never opens.
      acceptedAt: nowUtc(),
    });
  });
  } catch (err) {
    // A lost claim is a clean rollback (zero rows written), not a fault.
    if (err instanceof SosClaimLostError) {
      return { error: "Another doctor accepted this request first." };
    }
    throw err;
  }

  // Tell other offered doctors it's taken (live + notification).
  const otherOffers = await db
    .select({ doctorId: sosOffers.doctorId })
    .from(sosOffers)
    .where(and(eq(sosOffers.sosRequestId, requestId), ne(sosOffers.doctorId, doctorId)));
  broadcastToMany(otherOffers.map((o) => o.doctorId), { type: "sos:taken", requestId });
  for (const o of otherOffers) {
    void notifyUser({
      userId: o.doctorId,
      title: "Emergency request taken",
      message: "Another doctor accepted this emergency request.",
      type: "info",
      link: "/doctor/emergency",
    });
    // Native push with the taken signal: the losing doctor's open alert
    // dismisses INSTANTLY on this (no waiting for the feed poll).
    void sendNativePushToUser(o.doctorId, {
      title: "Emergency request taken",
      body: "Another doctor accepted this emergency request.",
      url: "/doctor/emergency", kind: "sos:taken", requestId,
      critical: false,
    });
  }

  // Notify the patient that a doctor is on the way (in-app).
  const [patient] = await db
    .select({ phone: users.phone })
    .from(users)
    .where(eq(users.id, req.patientId))
    .limit(1);
  // Live nudge to the patient's open tracker (SSE) → refetch + toast.
  broadcastToPatient(req.patientId, { type: "sos:status", requestId, status: "accepted" });
  void notifyUser({
    userId: req.patientId,
    title: "Doctor on the way",
    message: `Dr. ${doctor.name} has accepted your emergency request. Help is on the way.`,
    type: "success",
    link: "/patient/emergency",
  });

  void auditLog({
    userId: doctorId,
    action: "sos_accepted",
    // Masked (remediation S6): audit logs are broadly readable — a raw phone
    // number here would defeat the masked-calling privacy model.
    metadata: { requestId, patientId: req.patientId, patientPhone: maskPhone(patient?.phone) },
  });

  revalidatePath("/doctor/emergency");
  // The plaintext OTP and ETA go to the doctor's panel only. The patient is
  // asked to obtain the code from the doctor verbally — that is the identity
  // check, so it must never be served to the patient's own session.
  return { error: null, otp, etaMinutes: etaMinutes ?? undefined };
}

/** Doctor declines their own offer (idempotent). */
export async function declineSos(requestId: number): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  await db
    .update(sosOffers)
    .set({ status: "declined", respondedAt: new Date() })
    .where(and(eq(sosOffers.sosRequestId, requestId), eq(sosOffers.doctorId, doctorId), eq(sosOffers.status, "broadcast")));
  void auditLog({ userId: doctorId, action: "sos_declined", metadata: { requestId } });
  revalidatePath("/doctor/emergency");
  return { error: null };
}

/**
 * Patient cancels their own request (owner-only) — before OR after a doctor
 * has claimed it. A claimed (doctor en route) request also ends the open
 * sos_cases row so the doctor's app stops streaming GPS; no bill is generated
 * for a cancelled case (billing only happens on completion).
 */
export async function cancelSos(requestId: number): Promise<SosActionResult> {
  const user = await requirePatient();
  // Who had claimed it, so the en-route doctor can be told directly.
  const [req] = await db
    .select({ acceptedBy: sosRequests.acceptedBy, status: sosRequests.status })
    .from(sosRequests)
    .where(and(eq(sosRequests.id, requestId), eq(sosRequests.patientId, user.id)))
    .limit(1);
  if (!req) return { error: "Emergency request not found." };

  const claimed = await db
    .update(sosRequests)
    .set({ status: "cancelled", cancelledAt: new Date(), updatedAt: new Date() })
    .where(and(eq(sosRequests.id, requestId), eq(sosRequests.patientId, user.id), inArray(sosRequests.status, ["pending", "accepted"])));
  // Only pending/accepted requests are cancellable — completed/expired ones
  // are terminal and the caller must not be told the cancel succeeded.
  if (claimed[0].affectedRows !== 1) {
    return { error: "This request can no longer be cancelled." };
  }

  // End the claiming doctor's open case, if one existed.
  await db
    .update(sosCases)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.status, "open")));

  // Kill every live offer — broadcast (other offered doctors' feeds) AND
  // accepted (the claiming doctor's active bucket) — so the request leaves
  // every doctor's feed immediately. The mobile feed buckets key on offer
  // status, not request status, and 'expired' is the same terminal state
  // expiry.ts uses.
  await db
    .update(sosOffers)
    .set({ status: "expired", respondedAt: new Date() })
    .where(and(eq(sosOffers.sosRequestId, requestId), inArray(sosOffers.status, ["broadcast", "accepted"])));

  const offers = await db
    .select({ doctorId: sosOffers.doctorId })
    .from(sosOffers)
    .where(eq(sosOffers.sosRequestId, requestId));
  broadcastToMany(offers.map((o) => o.doctorId), { type: "sos:cancelled", requestId });
  if (req.acceptedBy) {
    void notifyUser({
      userId: req.acceptedBy,
      title: "Emergency request cancelled",
      message: "The patient cancelled this emergency request. You are released from the case.",
      type: "warning",
      link: "/doctor/emergency",
    });
  }
  broadcastToPatient(user.id, { type: "sos:status", requestId, status: "cancelled" });
  void auditLog({ userId: user.id, action: "sos_cancelled", metadata: { requestId, wasAccepted: req.acceptedBy != null } });
  revalidatePath("/patient/emergency");
  return { error: null };
}

/**
 * Accepting doctor marks the case completed. Generates the patient's bill
 * (base + distance, floored at the minimum fare) and links it to the case.
 *
 * A billing failure never blocks completion: an un-billed completed case is
 * recoverable from the case row, but a case stuck open because billing failed
 * is not.
 */
export async function completeSos(requestId: number): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  // Case + request flip ATOMICALLY (specs/db-integrity): a half-completed
  // state (case closed, tracker still "accepted") is unreadable to both
  // clients. Billing stays deliberately outside — a billing failure must
  // never block completion (see billSosCase).
  await db.transaction(async (tx) => {
    await tx
      .update(sosCases)
      .set({ status: "completed", updatedAt: nowUtc() })
      .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId)));
    // Keep the request in sync so the patient tracker flips to resolved.
    await tx
      .update(sosRequests)
      .set({ status: "completed", updatedAt: nowUtc() })
      .where(and(eq(sosRequests.id, requestId), eq(sosRequests.acceptedBy, doctorId)));
  });
  const [req] = await db
    .select({ patientId: sosRequests.patientId })
    .from(sosRequests)
    .where(eq(sosRequests.id, requestId))
    .limit(1);
  if (req) {
    broadcastToPatient(req.patientId, { type: "sos:status", requestId, status: "completed" });
    void notifyUser({
      userId: req.patientId,
      title: "Emergency resolved",
      message: "The emergency response has been completed. Stay safe.",
      type: "success",
      link: "/patient/emergency",
    });
  }

  // ── Earnings ledger: bill the visit, then link the bill to the case ──
  if (req) {
    await billSosCase(requestId, req.patientId, doctorId);
  }

  void auditLog({ userId: doctorId, action: "sos_completed", metadata: { requestId } });
  revalidatePath("/doctor/emergency");
  revalidatePath("/patient/emergency");
  return { error: null };
}

/**
 * Doctor marks arrival at the patient. Sets the arrival timestamp the patient
 * tracker reads; separate from OTP verification so the two states are
 * independently observable ("doctor is here" vs "identity confirmed").
 */
export async function markSosArrived(requestId: number): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  const [caseRow] = await db
    .select({ arrivedAt: sosCases.arrivedAt, patientId: sosCases.patientId })
    .from(sosCases)
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId)))
    .limit(1);
  if (!caseRow) return { error: "Case not found." };
  if (caseRow.arrivedAt) return { error: "Already marked as arrived." };
  await db
    .update(sosCases)
    .set({ arrivedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId)));
  broadcastToPatient(Number(caseRow.patientId), { type: "sos:status", requestId, status: "accepted" });
  // Distinct arrival signal + notification: the patient must KNOW the doctor
  // is at their location, not infer it from a banner on the next poll.
  broadcastToPatient(Number(caseRow.patientId), { type: "sos:arrived", requestId });
  void notifyUser({
    userId: Number(caseRow.patientId),
    title: "Your doctor is at your location",
    message: "Your emergency doctor has arrived. Verify them with the code and start your consultation.",
    type: "success",
    link: "/patient/emergency",
  });
  void sendNativePushToUser(Number(caseRow.patientId), {
    title: "Your doctor is at your location",
    body: "Your emergency doctor has arrived. Verify them with the code and start your consultation.",
    url: "/patient/emergency", kind: "sos:arrived", requestId,
    critical: true,
  });
  revalidatePath("/doctor/emergency");
  revalidatePath("/patient/emergency");
  return { error: null };
}

const otpSchema = z.object({ otp: z.string().trim().regex(/^\d{6}$/, "Enter the 6-digit code.") });

/**
 * Doctor confirms the patient's identity with the code from acceptSos. The
 * row stores only the sha256 digest, compared in constant time; the plaintext
 * never leaves the doctor's panel.
 */
export async function verifySosOtp(requestId: number, otp: string): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  const parsed = otpSchema.safeParse({ otp });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid code." };

  const [caseRow] = await db
    .select({ patientOtp: sosCases.patientOtp, patientId: sosCases.patientId })
    .from(sosCases)
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId)))
    .limit(1);
  if (!caseRow?.patientOtp) return { error: "No arrival code for this case." };

  const candidate = crypto.createHash("sha256").update(parsed.data.otp).digest("hex");
  // Both are 64-char hex digests, so the buffers are equal length.
  const match = crypto.timingSafeEqual(Buffer.from(candidate, "hex"), Buffer.from(caseRow.patientOtp, "hex"));
  if (!match) return { error: "Incorrect code." };

  await db
    .update(sosCases)
    .set({ otpVerifiedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId)));
  broadcastToPatient(Number(caseRow.patientId), { type: "sos:status", requestId, status: "accepted" });
  revalidatePath("/doctor/emergency");
  revalidatePath("/patient/emergency");
  return { error: null };
}

const ratingSchema = z.object({
  rating: z.coerce.number().int().min(1).max(5),
  note: z.string().trim().max(500).optional(),
});

/** Per-case cap on masked calls — anti-harassment / cost guard. */
const MAX_MASKED_CALLS_PER_CASE = 5;

export type MaskedCallActionResult =
  | { error: string; code?: "MASKED_CALL_UNAVAILABLE" }
  | { error: null; connected: true };

/**
 * Bridge a masked voice call between the patient and the accepted doctor
 * (remediation S6, spec Flow 4.2).
 *
 * WHO may call this: the patient who owns the case, or the doctor who
 * accepted it. Nobody else — not another offered doctor, not staff.
 *
 * PRIVACY: neither party's real number is returned, logged, or stored on
 * the case; only the Exotel call sid is. Both parties see the Exotel
 * virtual number (EXOTEL_CALLER_ID).
 */
export type SosEmrInput = {
  vitals: { bp?: string; pulse?: string; spo2?: string; temp?: string };
  medications?: string[];
  prescription?: string;
  transferRecommended?: boolean;
};

/**
 * Persist the emergency EMR (migration 0038, Flows 4.4 + 6.3).
 *
 * Found during the offline-queue work: the clinical payload the doctor
 * records on the EMR screen was never stored — completion only flipped the
 * status and billed. This action is the clinical record's home: upsert per
 * case, guarded to the accepting doctor, replayable by the mobile offline
 * queue (last write wins — one writer per case).
 */
export async function saveSosEmr(
  requestId: number,
  emr: SosEmrInput
): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  if (!Number.isInteger(requestId) || requestId <= 0) return { error: "Invalid request." };

  const [caseRow] = await db
    .select({ id: sosCases.id, status: sosCases.status })
    .from(sosCases)
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId)))
    .limit(1);
  if (!caseRow) return { error: "Emergency case not found." };
  if (caseRow.status === "cancelled") return { error: "This case was cancelled." };

  await db
    .update(sosCases)
    .set({
      emrData: {
        vitals: emr.vitals ?? {},
        medications: Array.isArray(emr.medications) ? emr.medications : [],
        prescription: typeof emr.prescription === "string" ? emr.prescription.slice(0, 5000) : "",
        transferRecommended: emr.transferRecommended === true,
      },
      emrRecordedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(sosCases.id, caseRow.id));

  void auditLog({
    userId: doctorId,
    action: "consultation_saved",
    metadata: { requestId, kind: "sos_emr", transferRecommended: emr.transferRecommended === true },
  });

  return { error: null };
}

export async function requestMaskedCall(requestId: number): Promise<MaskedCallActionResult> {
  const user = await getCurrentUser();
  if (!user) return { error: "Please sign in first." };

  const [req] = await db
    .select({ patientId: sosRequests.patientId, acceptedBy: sosRequests.acceptedBy, status: sosRequests.status })
    .from(sosRequests)
    .where(eq(sosRequests.id, requestId))
    .limit(1);
  // IDOR-safe: a foreign request looks exactly like a miss.
  if (!req) return { error: "Emergency request not found." };

  const isPatient = user.id === req.patientId;
  const isAcceptedDoctor = req.acceptedBy !== null && resolveDoctorId(user) === req.acceptedBy && user.role === "doctor";
  if (!isPatient && !isAcceptedDoctor) {
    return { error: "Emergency request not found." };
  }
  if (!req.acceptedBy) return { error: "No doctor has accepted this request yet." };
  if (req.status === "cancelled" || req.status === "expired") {
    return { error: "This emergency request is closed." };
  }

  const [caseRow] = await db
    .select({
      id: sosCases.id,
      maskedCallCount: sosCases.maskedCallCount,
      status: sosCases.status,
    })
    .from(sosCases)
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, req.acceptedBy)))
    .limit(1);
  if (!caseRow || caseRow.status === "cancelled") return { error: "Emergency case not found." };
  if (caseRow.maskedCallCount >= MAX_MASKED_CALLS_PER_CASE) {
    return { error: "Too many calls on this case. Use the in-app chat instead." };
  }

  // Both real numbers, read only inside this function and never returned.
  const [numbers] = await db
    .select({ patientPhone: users.phone })
    .from(users)
    .where(eq(users.id, req.patientId))
    .limit(1);
  const [doctorNumber] = await db
    .select({ phone: users.phone })
    .from(users)
    .where(eq(users.id, req.acceptedBy))
    .limit(1);
  if (!numbers?.patientPhone || !doctorNumber?.phone) {
    return { error: "A phone number is missing for one side of this call." };
  }

  // The requester is called first (leg A), then the bridge dials the other
  // party (leg B) — so the requester sees the incoming call immediately.
  const requesterPhone = isPatient ? numbers.patientPhone : doctorNumber.phone;
  const otherPhone = isPatient ? doctorNumber.phone : numbers.patientPhone;

  const result = await createMaskedCall(requesterPhone, otherPhone);
  if (!result.ok) {
    if (result.reason === "not-configured") {
      return { error: "Masked calling is not available right now.", code: "MASKED_CALL_UNAVAILABLE" };
    }
    return { error: result.reason === "invalid-number" ? "A phone number on this case is invalid." : "Could not connect the call. Please try again." };
  }

  await db
    .update(sosCases)
    .set({
      maskedCallSid: result.callSid,
      maskedCallAt: new Date(),
      maskedCallCount: caseRow.maskedCallCount + 1,
      updatedAt: new Date(),
    })
    .where(eq(sosCases.id, caseRow.id));

  void auditLog({
    userId: user.id,
    action: "sos_masked_call",
    metadata: {
      requestId,
      callSid: result.callSid,
      callerRole: isPatient ? "patient" : "doctor",
      callerPhone: maskPhone(requesterPhone),
      calleePhone: maskPhone(otherPhone),
    },
  });

  return { error: null, connected: true };
}

/** Patient rates a completed SOS case (one rating per case). */
export async function rateSosCase(
  requestId: number,
  rating: number,
  note: string
): Promise<SosActionResult> {
  const user = await requirePatient();
  const parsed = ratingSchema.safeParse({ rating, note });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Invalid rating." };

  const [caseRow] = await db
    .select({
      id: sosCases.id,
      doctorId: sosCases.doctorId,
      status: sosCases.status,
      rating: sosCases.rating,
    })
    .from(sosCases)
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.patientId, user.id)))
    .limit(1);
  if (!caseRow) return { error: "Case not found." };
  if (caseRow.status !== "completed") return { error: "This visit is not completed yet." };
  if (caseRow.rating !== null) return { error: "You already rated this visit." };

  await db
    .update(sosCases)
    .set({ rating: parsed.data.rating, ratingNote: parsed.data.note ?? null, updatedAt: new Date() })
    .where(eq(sosCases.id, caseRow.id));

  void notifyUser({
    userId: caseRow.doctorId,
    title: "New SOS rating",
    message: `The patient rated the emergency visit ${parsed.data.rating}/5.`,
    type: "success",
    link: "/doctor/emergency",
  });
  revalidatePath("/patient/emergency");
  return { error: null };
}

/**
 * Bill a completed SOS case: base fare + distance, floored at the minimum.
 * Resolves (or creates) the doctor's own "Emergency Home Visit" billing type
 * — never the generic "Consultation" type, whose default amount would corrupt
 * the ledger.
 */
async function billSosCase(requestId: number, patientId: number, doctorId: number): Promise<void> {
  try {
    const [caseRow] = await db
      .select({
        distanceKm: sosCases.distanceKm,
        billingId: sosCases.billingId,
        otpVerifiedAt: sosCases.otpVerifiedAt,
        clinicId: sosCases.clinicId,
      })
      .from(sosCases)
      .where(eq(sosCases.sosRequestId, requestId))
      .limit(1);
    if (!caseRow || caseRow.billingId !== null) return;

    const distanceKm = Number(caseRow.distanceKm ?? 0);
    // Owner-editable pricing (migration 0034): the accepting doctor's
    // clinic → business → sos_settings row; falls back to the env defaults
    // when the business has no row. Surge is the owner's manual toggle.
    const settings = await getSosSettingsForClinic(caseRow.clinicId);
    const fare = computeSosFare(distanceKm, settings);

    let billingTypeId: number;
    const [existing] = await db
      .select({ id: billingTypes.id })
      .from(billingTypes)
      .where(and(eq(billingTypes.doctorId, doctorId), eq(billingTypes.name, "Emergency Home Visit")))
      .limit(1);
    if (existing) {
      billingTypeId = existing.id;
    } else {
      const [created] = await db.insert(billingTypes).values({
        doctorId,
        name: "Emergency Home Visit",
        defaultAmount: "0",
        description: "SOS emergency dispatch",
        isActive: true,
      });
      billingTypeId = Number(created.insertId);
    }

    const billNumber = generateBillNumber();
    // Bill insert + case link ATOMICALLY (specs/db-integrity): a bill that
    // never links back to its case is an orphaned receivable the practice
    // cannot see.
    await db.transaction(async (tx) => {
      const [bill] = await tx.insert(billings).values({
        billNumber,
        patientId,
        doctorId,
        billingTypeId,
        totalAmount: String(fare),
        receivedAmount: "0",
        pendingAmount: String(fare),
        paymentMethod: "cash",
        status: "pending",
        billDate: nowUtc().toISOString().slice(0, 10),
        notes: `SOS emergency dispatch #${requestId}`,
      });

      await tx
        .update(sosCases)
        .set({ billingId: Number(bill.insertId) })
        .where(eq(sosCases.sosRequestId, requestId));
    });
  } catch (err) {
    // Completing the case matters more than the bill; an un-billed case is
    // recoverable, a case stuck open is not.
    console.error(
      `[sos] billing failed for request ${requestId}:`,
      err instanceof Error ? err.message : err
    );
  }
}

/** Doctor toggles on-duty availability (opt-in for SOS dispatch). */
export async function setDoctorOnDuty(
  onDuty: boolean,
  coords?: { latitude?: number | null; longitude?: number | null }
): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const updateData: { onDuty: boolean; updatedAt: Date; latitude?: string; longitude?: string } = {
    onDuty,
    updatedAt: new Date(),
  };
  if (coords?.latitude != null && coords?.longitude != null) {
    updateData.latitude = String(coords.latitude);
    updateData.longitude = String(coords.longitude);
  }
  await db.update(users).set(updateData).where(eq(users.id, doctor.id));
  revalidatePath("/doctor/emergency");
  return { error: null };
}

/**
 * Doctor updates their live location for the accepted emergency case.
 * Called periodically (e.g. every 5s) while en route so the patient sees
 * the doctor moving on the map (Uber-style live tracking).
 *
 * TWO changes over the original (audit P6/P7):
 *
 * 1. PING THROTTLE. A GPS client that pings as fast as it likes rewrites a
 *    `sos_cases` row per ping and drags the patient's tracker along with it.
 *    Pings faster than SOS_LOCATION_PING_INTERVAL_S are now COALESCED rather
 *    than written: the caller still gets a valid answer (the currently stored
 *    ETA), so a well-behaved client is unaffected and a runaway one is stopped
 *    without a 429 it would have to handle. The read is against the
 *    `doctor_last_seen_at` we already write, so the throttle adds no state.
 *
 * 2. ROAD-AWARE ETA. The ETA was haversine / 30 km/h — a straight line, which
 *    is badly wrong across a river or a one-way grid. It now goes through
 *    `estimateEtaMinutes`, which uses a road provider when one is registered
 *    and falls back to exactly the old formula when it is not (the default).
 *    The straight-line distance is still computed because it is the fare basis.
 */
export async function updateDoctorLocation(
  requestId: number,
  latitude: number,
  longitude: number
): Promise<SosActionResult> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  if (!Number.isInteger(requestId) || requestId <= 0) return { error: "Invalid request." };
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { error: "Invalid location." };
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return { error: "Invalid coordinates." };

  // Only the accepting doctor of an open case may update location.
  const [caseRow] = await db
    .select({
      patientLatitude: sosRequests.latitude,
      patientLongitude: sosRequests.longitude,
      lastSeenAt: sosCases.doctorLastSeenAt,
      storedEta: sosCases.etaMinutes,
    })
    .from(sosCases)
    .innerJoin(sosRequests, eq(sosRequests.id, sosCases.sosRequestId))
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId), eq(sosCases.status, "open")))
    .limit(1);
  if (!caseRow) return { error: "This emergency case is not yours to track." };

  // Coalesced ping: accept the write but skip the row update when the last
  // accepted one is still inside the interval. Returns the stored ETA so the
  // client's countdown stays correct — it just stops being the write driver.
  if (SOS_LOCATION_PING_INTERVAL_S > 0 && caseRow.lastSeenAt) {
    const sinceLastMs = Date.now() - caseRow.lastSeenAt.getTime();
    if (sinceLastMs < SOS_LOCATION_PING_INTERVAL_S * 1000) {
      return { error: null, etaMinutes: caseRow.storedEta ?? undefined, throttled: true };
    }
  }

  const patientLat = parseCoord(caseRow.patientLatitude);
  const patientLng = parseCoord(caseRow.patientLongitude);

  let etaMinutes: number | null = null;
  let etaBasis: "road" | "straight-line" | undefined;
  if (patientLat !== null && patientLng !== null) {
    const dist = haversineKm(latitude, longitude, patientLat, patientLng);
    // Road distance when a provider is registered, else the straight line.
    // Always falls back — a dead map API must never cost a patient their ETA.
    const eta = await estimateEtaMinutes({
      from: { lat: latitude, lng: longitude },
      to: { lat: patientLat, lng: patientLng },
      straightLineKm: dist,
    });
    etaMinutes = eta.minutes;
    etaBasis = eta.basis;
  }

  await db
    .update(sosCases)
    .set({
      doctorLatitude: String(latitude),
      doctorLongitude: String(longitude),
      doctorLastSeenAt: new Date(),
      etaMinutes: etaMinutes,
      updatedAt: new Date(),
    })
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.doctorId, doctorId), eq(sosCases.status, "open")));

  // Live nudge so the patient's tracker refreshes the map + countdown.
  const [req] = await db
    .select({ patientId: sosRequests.patientId })
    .from(sosRequests)
    .where(eq(sosRequests.id, requestId))
    .limit(1);
  if (req) {
    broadcastToPatient(req.patientId, { type: "sos:status", requestId, status: "tracking" });
  }

  return { error: null, etaMinutes: etaMinutes ?? undefined, etaBasis, throttled: false };
}

/**
 * Patient updates their OWN live location for an accepted case (audit P8).
 *
 * The pickup point was frozen at trigger time, so a patient who was moved —
 * walked to the building's gate, told to wait under a lamp post, or simply
 * standing somewhere different after ten minutes of waiting — could not fix
 * it. The doctor's ETA and the fare both keyed off a stale coordinate.
 *
 * Scoped to the patient who owns the request AND only while the case is open,
 * so a patient cannot edit a completed case's distance basis after the fact.
 * The doctor's ETA is recomputed against the NEW position, and the patient's
 * tracker is nudged so the map follows the new pin.
 */
export async function updatePatientLocation(
  requestId: number,
  latitude: number,
  longitude: number
): Promise<SosActionResult> {
  const patient = await requirePatient();
  if (!Number.isInteger(requestId) || requestId <= 0) return { error: "Invalid request." };
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) return { error: "Invalid location." };
  if (Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return { error: "Invalid coordinates." };

  // Ownership + open-case guard in one predicate.
  const [caseRow] = await db
    .select({
      sosRequestId: sosCases.sosRequestId,
      doctorId: sosCases.doctorId,
      doctorLatitude: sosCases.doctorLatitude,
      doctorLongitude: sosCases.doctorLongitude,
      storedEta: sosCases.etaMinutes,
    })
    .from(sosCases)
    .innerJoin(sosRequests, eq(sosRequests.id, sosCases.sosRequestId))
    .where(
      and(
        eq(sosCases.sosRequestId, requestId),
        eq(sosRequests.patientId, patient.id),
        eq(sosCases.status, "open")
      )
    )
    .limit(1);
  if (!caseRow) return { error: "This emergency case is not yours to update." };

  // Same ping throttle as the doctor's, keyed on the case's own timestamp so
  // the two clients cannot starve each other's updates.
  const [fresh] = await db
    .select({ updatedAt: sosCases.updatedAt })
    .from(sosCases)
    .where(eq(sosCases.sosRequestId, requestId))
    .limit(1);
  if (SOS_LOCATION_PING_INTERVAL_S > 0 && fresh?.updatedAt) {
    const sinceLastMs = Date.now() - fresh.updatedAt.getTime();
    if (sinceLastMs < SOS_LOCATION_PING_INTERVAL_S * 1000) {
      return { error: null, etaMinutes: caseRow.storedEta ?? undefined, throttled: true };
    }
  }

  await db
    .update(sosRequests)
    .set({ latitude: String(latitude), longitude: String(longitude), updatedAt: new Date() })
    .where(and(eq(sosRequests.id, requestId), eq(sosRequests.patientId, patient.id)));

  // Recompute the doctor's ETA against the patient's NEW position so their
  // countdown tracks the real pickup point, not the one from ten minutes ago.
  const doctorLat = parseCoord(caseRow.doctorLatitude);
  const doctorLng = parseCoord(caseRow.doctorLongitude);
  let etaMinutes: number | null = null;
  let etaBasis: "road" | "straight-line" | undefined;
  if (doctorLat !== null && doctorLng !== null) {
    const dist = haversineKm(doctorLat, doctorLng, latitude, longitude);
    const eta = await estimateEtaMinutes({
      from: { lat: doctorLat, lng: doctorLng },
      to: { lat: latitude, lng: longitude },
      straightLineKm: dist,
    });
    etaMinutes = eta.minutes;
    etaBasis = eta.basis;
    await db
      .update(sosCases)
      .set({ etaMinutes, updatedAt: new Date() })
      .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.status, "open")));
  }

  broadcastToPatient(patient.id, { type: "sos:status", requestId, status: "tracking" });
  return { error: null, etaMinutes: etaMinutes ?? undefined, etaBasis, throttled: false };
}

/**
 * Web action wrapper for the patient's location refresh (audit P8).
 *
 * Mirrors `triggerSos`'s FormData contract so the tracker component can call
 * it the same way it calls the trigger, and both go through the same
 * `sosSchema` coordinate bounds (so an out-of-range latitude can never reach
 * the DB). Exists alongside the mobile route in
 * `app/api/mobile/patient/sos/[id]/location/route.ts` because the native app
 * cannot hold a server-action reference.
 */
export async function refreshPatientLocation(
  _prev: SosActionResult,
  formData: FormData
): Promise<SosActionResult> {
  const requestId = Number(formData.get("requestId"));
  if (!Number.isInteger(requestId) || requestId <= 0) {
    return { error: "Invalid request." };
  }
  const coords = sosSchema
    .pick({ latitude: true, longitude: true })
    .safeParse({ latitude: formData.get("latitude"), longitude: formData.get("longitude") });
  if (!coords.success) {
    return { error: coords.error.issues[0]?.message ?? "Invalid location." };
  }
  return updatePatientLocation(requestId, coords.data.latitude, coords.data.longitude);
}

/** Doctor's own broadcast offers (initial load / polling fallback). */
export async function getMySosOffers() {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  const ttlCutoff = new Date(Date.now() - SOS_TTL_MIN * 60_000);
  const rows = await db
    .select({
      id: sosOffers.id,
      requestId: sosOffers.sosRequestId,
      distanceKm: sosOffers.distanceKm,
      status: sosOffers.status,
      complaint: sosRequests.complaint,
      patientName: users.name,
      createdAt: sosRequests.createdAt,
    })
    .from(sosOffers)
    .innerJoin(sosRequests, eq(sosRequests.id, sosOffers.sosRequestId))
    .innerJoin(users, eq(users.id, sosRequests.patientId))
    .where(
      and(
        eq(sosOffers.doctorId, doctorId),
        eq(sosOffers.status, "broadcast"),
        eq(sosRequests.status, "pending"),
        gt(sosRequests.createdAt, ttlCutoff)
      )
    )
    .orderBy(desc(sosRequests.createdAt));
  return rows.map((r) => ({
    id: r.id,
    requestId: r.requestId,
    distanceKm: r.distanceKm,
    complaint: r.complaint,
    patient: maskPatient(r.patientName),
    createdAt: r.createdAt,
  }));
}

/** Patient's latest ACTIVE request (pending or accepted) — for tracker resume. */
export async function getMyActiveRequest() {
  const user = await requirePatient();
  const [req] = await db
    .select()
    .from(sosRequests)
    .where(and(eq(sosRequests.patientId, user.id), sql`${sosRequests.status} IN ('pending','accepted')`))
    .orderBy(desc(sosRequests.createdAt))
    .limit(1);
  return req ?? null;
}

/** Doctor's current open case (for the en-route banner + live map resume). */
export async function getMyActiveCase() {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  const [caseRow] = await db
    .select({
      sosRequestId: sosCases.sosRequestId,
      patientLatitude: sosRequests.latitude,
      patientLongitude: sosRequests.longitude,
      etaMinutes: sosCases.etaMinutes,
      distanceKm: sosCases.distanceKm,
      arrivedAt: sosCases.arrivedAt,
      otpVerifiedAt: sosCases.otpVerifiedAt,
      // patientOtp is deliberately NOT selected: it holds only the sha256
      // digest and must never cross to the client.
    })
    .from(sosCases)
    .innerJoin(sosRequests, eq(sosRequests.id, sosCases.sosRequestId))
    .where(and(eq(sosCases.doctorId, doctorId), eq(sosCases.status, "open")))
    .orderBy(desc(sosCases.createdAt))
    .limit(1);
  return caseRow ?? null;
}

/** Patient's past SOS requests (resolved/cancelled/expired) — history view. */
/**
 * The patient's terminal SOS requests, newest-first, capped at 30 — with the
 * cursor-page probe (specs/api-platform pagination) built in: one query
 * fetches limit+1 and reports `hasMore`. `cursor` keys the NEXT page (rows
 * older than the given request id); absent — the web page's call — behavior
 * is the historical first page.
 */
export type SosHistoryRow = {
  id: number;
  status: string;
  complaint: string | null;
  createdAt: Date | null;
  acceptedAt: Date | null;
  cancelledAt: Date | null;
  acceptedBy: string | null;
  rating: number | null;
  distanceKm: string | null;
  fare: string | null;
};

export async function getMySosHistoryPage(
  cursor?: number
): Promise<{ rows: SosHistoryRow[]; hasMore: boolean }> {
  const user = await requirePatient();
  const rows = await db
    .select({
      id: sosRequests.id,
      status: sosRequests.status,
      complaint: sosRequests.complaint,
      createdAt: sosRequests.createdAt,
      acceptedAt: sosRequests.acceptedAt,
      cancelledAt: sosRequests.cancelledAt,
      acceptedBy: users.name,
      rating: sosCases.rating,
      distanceKm: sosCases.distanceKm,
      fare: billings.totalAmount,
    })
    .from(sosRequests)
    .leftJoin(users, eq(users.id, sosRequests.acceptedBy))
    .leftJoin(sosCases, eq(sosCases.sosRequestId, sosRequests.id))
    .leftJoin(billings, eq(billings.id, sosCases.billingId))
    .where(
      and(
        eq(sosRequests.patientId, user.id),
        sql`${sosRequests.status} IN ('completed','cancelled','expired')`,
        ...(cursor ? [lt(sosRequests.id, cursor)] : [])
      )
    )
    .orderBy(desc(sosRequests.id))
    .limit(31);
  const hasMore = rows.length > 30;
  return { rows: rows.slice(0, 30), hasMore };
}

export async function getMySosHistory() {
  return (await getMySosHistoryPage()).rows;
}

/** Doctor's past SOS cases — history view. */
/**
 * The doctor's past SOS cases, newest-first, capped at 20 — cursor-page
 * probe built in (specs/api-platform pagination), same contract as
 * `getMySosHistoryPage`. Keyset on the case id.
 */
export type SosCaseHistoryRow = {
  id: number;
  requestId: number;
  status: string;
  acceptedAt: Date | null;
  updatedAt: Date | null;
  patientName: string | null;
  complaint: string | null;
};

export async function getMySosCaseHistoryPage(
  cursor?: number
): Promise<{ rows: SosCaseHistoryRow[]; hasMore: boolean }> {
  const doctor = await requireDoctor();
  const doctorId = resolveDoctorId(doctor);
  const rows = await db
    .select({
      id: sosCases.id,
      requestId: sosCases.sosRequestId,
      status: sosCases.status,
      acceptedAt: sosCases.acceptedAt,
      updatedAt: sosCases.updatedAt,
      patientName: users.name,
      complaint: sosRequests.complaint,
    })
    .from(sosCases)
    .innerJoin(sosRequests, eq(sosRequests.id, sosCases.sosRequestId))
    .innerJoin(users, eq(users.id, sosCases.patientId))
    .where(
      and(
        eq(sosCases.doctorId, doctorId),
        ne(sosCases.status, "open"),
        ...(cursor ? [lt(sosCases.id, cursor)] : [])
      )
    )
    .orderBy(desc(sosCases.id))
    .limit(21);
  const hasMore = rows.length > 20;
  return { rows: rows.slice(0, 20), hasMore };
}

export async function getMySosCaseHistory() {
  return (await getMySosCaseHistoryPage()).rows;
}
