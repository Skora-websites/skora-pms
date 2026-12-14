/**
 * Unresponsive-claim release (lib/dispatch/release.ts).
 *
 * A claiming doctor who stops streaming GPS for 2 min loses the case: the
 * request returns to pending, the case closes, the doctor is notified, and the
 * alert re-offers to in-radius on-duty doctors. A doctor with a fresh ping is
 * never released.
 *
 * Run: npm run test
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";
import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "@/lib/db";
import { notifications, sosCases, sosOffers, sosRequests, users } from "@/lib/db/schema";
import { releaseUnresponsiveClaim } from "../release";
import { decryptSecret, encryptSecret } from "@/lib/security/crypto";

const PATIENT_LAT = "12.9716";
const PATIENT_LNG = "77.5946";
const STALE = new Date(Date.now() - 10 * 60_000);
const FRESH = new Date();

/** An accepted request + open case. pingStale controls the release trigger. */
async function makeClaimedCase(opts: { pingStale: boolean }) {
  const patientId = await makeUser({ role: "patient" });
  const doctorId = await makeUser({ role: "doctor" });
  const [req] = await db
    .insert(sosRequests)
    .values({
      patientId,
      status: "accepted",
      latitude: PATIENT_LAT,
      longitude: PATIENT_LNG,
      radiusKm: 10,
      acceptedBy: doctorId,
      acceptedAt: STALE,
      sourcePlatform: "android",
      sourceDeviceId: "rn-test",
    })
    .$returningId();
  const requestId = Number(req.id);
  await db.insert(sosCases).values({
    sosRequestId: requestId,
    patientId,
    doctorId,
    status: "open",
    acceptedAt: STALE,
    doctorLastSeenAt: opts.pingStale ? STALE : FRESH,
    patientOtp: "ab".repeat(32),
    patientOtpEncrypted: encryptSecret("123456"),
  });
  return { requestId, patientId, doctorId };
}

/** A second doctor on duty at the patient's coords, for the re-offer. */
async function makeNearbyOnDutyDoctor() {
  const doctorId = await makeUser({ role: "doctor" });
  await db
    .update(users)
    .set({ onDuty: true, latitude: PATIENT_LAT, longitude: PATIENT_LNG })
    .where(eq(users.id, doctorId));
  return doctorId;
}

test("a silent claiming doctor is released and the alert re-offers", async () => {
  await withCleanFixtures(async () => {
    const { requestId, doctorId } = await makeClaimedCase({ pingStale: true });
    await makeNearbyOnDutyDoctor();

    const released = await releaseUnresponsiveClaim(requestId);
    assert.equal(released, true, "stale-ping claim releases");

    const [req] = await db
      .select({ status: sosRequests.status, acceptedBy: sosRequests.acceptedBy })
      .from(sosRequests)
      .where(eq(sosRequests.id, requestId));
    assert.equal(req.status, "pending", "request back to pending");
    assert.equal(req.acceptedBy, null, "claim cleared");

    const [c] = await db
      .select({ status: sosCases.status })
      .from(sosCases)
      .where(eq(sosCases.sosRequestId, requestId));
    assert.equal(c.status, "cancelled", "the abandoned case closed");

    const offers = await db
      .select({ doctorId: sosOffers.doctorId, status: sosOffers.status })
      .from(sosOffers)
      .where(eq(sosOffers.sosRequestId, requestId));
    assert.ok(offers.length > 0, "fresh broadcast offers exist after release");
    assert.ok(offers.every((o) => o.status === "broadcast"));

    const notes = await db
      .select({ title: notifications.title })
      .from(notifications)
      .where(eq(notifications.userId, doctorId));
    assert.ok(
      notes.some((n) => n.title === "Released from the emergency case"),
      "the released doctor is notified",
    );
  });
});

test("an actively pinging doctor is never released", async () => {
  await withCleanFixtures(async () => {
    const { requestId } = await makeClaimedCase({ pingStale: false });
    const released = await releaseUnresponsiveClaim(requestId);
    assert.equal(released, false, "fresh ping keeps the claim");
    const [req] = await db
      .select({ status: sosRequests.status })
      .from(sosRequests)
      .where(eq(sosRequests.id, requestId));
    assert.equal(req.status, "accepted");
  });
});

test("release is idempotent — a pending request is not re-released", async () => {
  await withCleanFixtures(async () => {
    const { requestId } = await makeClaimedCase({ pingStale: true });
    assert.equal(await releaseUnresponsiveClaim(requestId), true);
    assert.equal(await releaseUnresponsiveClaim(requestId), false, "already released");
  });
});

test("the patient-visible OTP round-trips from the encrypted column", async () => {
  await withCleanFixtures(async () => {
    const { requestId } = await makeClaimedCase({ pingStale: false });
    const [c] = await db
      .select({ enc: sosCases.patientOtpEncrypted, digest: sosCases.patientOtp })
      .from(sosCases)
      .where(and(eq(sosCases.sosRequestId, requestId)));
    assert.equal(decryptSecret(c.enc), "123456");
    assert.notEqual(c.enc, "123456", "stored encrypted, not plaintext");
    assert.notEqual(c.enc, c.digest, "stored encrypted, not the digest");
  });
});
