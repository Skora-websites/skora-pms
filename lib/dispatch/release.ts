import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { sosCases, sosOffers, sosRequests } from "@/lib/db/schema";
import { notifyUser } from "@/lib/notifications";
import { sendNativePushToUser } from "@/lib/push/native";
import { sweepPendingRequest } from "./discovery";
import { broadcastToPatient } from "./hub";

/**
 * Unresponsive-claim release: a doctor who accepts and then goes SILENT loses
 * the case. The doctor app streams GPS every ~4s while navigating
 * (`doctor_last_seen_at` stamps every ping), so the rule is:
 *
 *   now - GREATEST(case.accepted_at, COALESCE(case.doctor_last_seen_at, case.accepted_at)) > 2 min
 *
 * A navigating doctor is never released (they ping continuously); an abandoned
 * claim is released, the request returns to pending, and the alert is
 * re-broadcast to in-radius on-duty doctors. Driven inline by the patient's
 * status poll (the motivated poller — same pattern as expiry) plus the cron
 * sweep for closed apps.
 */
/** The release rule compares like-for-like clocks: every timestamp the app
 *  writes goes through mysql2, which serializes JS Dates as UTC wall-clock
 *  strings — so the cutoff is the same UTC wall-clock format, NOT the DB
 *  session clock (NOW() runs 5.5 h ahead of it in this deployment, which is
 *  also why TTL comparisons mixing NOW() with JS-written values never fire). */
const CLAIM_RELEASE_MS = 2 * 60_000;

function staleCutoffSql(): string {
  return new Date(Date.now() - CLAIM_RELEASE_MS).toISOString().slice(0, 23).replace("T", " ");
}

/**
 * Release one claimed request if its doctor has been silent past the cutoff.
 * Returns true when a release happened.
 */
export async function releaseUnresponsiveClaim(requestId: number): Promise<boolean> {
  const [row] = await db
    .select({
      doctorId: sosCases.doctorId,
      patientId: sosRequests.patientId,
      reqStatus: sosRequests.status,
      caseStatus: sosCases.status,
    })
    .from(sosRequests)
    .innerJoin(sosCases, eq(sosCases.sosRequestId, sosRequests.id))
    .where(
      and(
        eq(sosRequests.id, requestId),
        eq(sosRequests.status, "accepted"),
        eq(sosCases.status, "open"),
        // A verified identity check means the doctor is physically with the
        // patient — the consultation has begun. Silence (dead phone, no GPS)
        // must not cancel an in-progress visit and re-broadcast the
        // emergency; only an explicit complete/cancel ends it.
        isNull(sosCases.otpVerifiedAt),
        sql`GREATEST(${sosCases.acceptedAt}, COALESCE(${sosCases.doctorLastSeenAt}, ${sosCases.acceptedAt})) < ${staleCutoffSql()}`,
      ),
    )
    .limit(1);
  if (!row) return false;

  // Conditional reset: a concurrent complete/cancel always wins over a release.
  const released = await db
    .update(sosRequests)
    .set({ status: "pending", acceptedBy: null, acceptedAt: null, updatedAt: new Date() })
    .where(and(eq(sosRequests.id, requestId), eq(sosRequests.status, "accepted")));
  if (released[0].affectedRows !== 1) return false;

  await db
    .update(sosCases)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(sosCases.sosRequestId, requestId), eq(sosCases.status, "open")));

  // Every offer for the old claim is terminal — clear them so the re-dispatch
  // creates fresh broadcast offers for everyone in radius.
  await db.delete(sosOffers).where(eq(sosOffers.sosRequestId, requestId));

  void notifyUser({
    userId: row.doctorId,
    title: "Released from the emergency case",
    message: "No location updates were received, so the case was released and re-dispatched.",
    type: "warning",
    link: "/doctor/emergency",
  });
  void sendNativePushToUser(row.doctorId, {
    title: "Released from the emergency case",
    body: "No location updates were received, so the case was released and re-dispatched.",
    url: "/doctor/emergency",
    kind: "sos:cancelled",
    requestId,
  });

  // Patient flips back to the finding state, then the re-discovery below
  // re-offers the alert to in-radius on-duty doctors.
  broadcastToPatient(row.patientId, { type: "sos:status", requestId, status: "pending" });
  await sweepPendingRequest(requestId, { force: true });
  return true;
}

/** Release every unresponsive claim — the cron sweep companion to expiry's. */
export async function releaseUnresponsiveClaims(): Promise<number> {
  const rows = await db
    .select({ requestId: sosRequests.id })
    .from(sosRequests)
    .innerJoin(sosCases, eq(sosCases.sosRequestId, sosRequests.id))
    .where(
      and(
        eq(sosRequests.status, "accepted"),
        eq(sosCases.status, "open"),
        sql`GREATEST(${sosCases.acceptedAt}, COALESCE(${sosCases.doctorLastSeenAt}, ${sosCases.acceptedAt})) < ${staleCutoffSql()}`,
      ),
    )
    .limit(50);
  let released = 0;
  for (const row of rows) {
    if (await releaseUnresponsiveClaim(row.requestId)) released++;
  }
  return released;
}
