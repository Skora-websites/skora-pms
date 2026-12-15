import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { deviceRegistrations } from "../../../lib/db/schema";
import {
  decideTrustLevel,
  deviceBindingAllows,
  registerDevice,
  recordAttestation,
  sanitizeDeviceId,
  trustAllows,
} from "../../auth/device-trust";

/**
 * The device-trust layer (specs/device-trust; change tasks 3.1/3.3): the
 * server-validated record and its attestation state decide trust — headers
 * only name a device for lookup, and the compatibility mode is explicit.
 */

test("sanitized device ids are bounded, printable, and never empty", () => {
  assert.equal(sanitizeDeviceId("  dev-ABC123  "), "dev-ABC123");
  assert.equal(sanitizeDeviceId("a".repeat(200))?.length, 128);
  assert.equal(sanitizeDeviceId("bad\x00id"), "badid");
  assert.equal(sanitizeDeviceId(null), null);
  assert.equal(sanitizeDeviceId(""), null);
  // Any bounded printable token is a valid opaque id — the policy is
  // emptiness, not format.
  assert.equal(sanitizeDeviceId("///"), "///");
});

test("trust level derives from the SERVER-VERIFIED attestation state, never the client", () => {
  assert.equal(decideTrustLevel(null), "unregistered");
  assert.equal(decideTrustLevel({ attestationState: "none" }), "registered");
  assert.equal(decideTrustLevel({ attestationState: "play_integrity" }), "attested");
  assert.equal(decideTrustLevel({ attestationState: "app_attest" }), "attested");
});

test("the compatibility mode matrix: strict refuses unattested, audit and off permit", () => {
  for (const level of ["attested", "registered", "unregistered"] as const) {
    assert.equal(trustAllows("audit", level), true, `audit permits ${level}`);
    assert.equal(trustAllows("off", level), true, `off permits ${level}`);
  }
  assert.equal(trustAllows("strict", "attested"), true);
  assert.equal(trustAllows("strict", "registered"), false);
  assert.equal(trustAllows("strict", "unregistered"), false);
});

test("device binding: a bound session follows its device; the mode decides mismatches", () => {
  // Unbound sessions (web, old builds) are never affected.
  assert.deepEqual(deviceBindingAllows("strict", null, null), { allowed: true, downgraded: false });
  // Matching device: always fine.
  assert.deepEqual(deviceBindingAllows("strict", "dev-aaa", "dev-aaa"), {
    allowed: true,
    downgraded: false,
  });
  // Mismatch: strict refuses; audit/off downgrade-log and allow.
  assert.deepEqual(deviceBindingAllows("strict", "dev-aaa", "dev-bbb"), {
    allowed: false,
    downgraded: true,
  });
  assert.deepEqual(deviceBindingAllows("audit", "dev-aaa", "dev-bbb"), {
    allowed: true,
    downgraded: true,
  });
  assert.deepEqual(deviceBindingAllows("audit", "dev-aaa", null), {
    allowed: true,
    downgraded: true,
  });
});

test("device registration is idempotent per (user, device) and preserves attestation", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser({ role: "doctor" });
    const deviceId = `dev-reg-${Date.now()}-test`;

    const first = await registerDevice({ userId, deviceId, platform: "android" });
    assert.equal(first.attestationState, "none");

    // The server records an attestation verdict (never client-asserted).
    await recordAttestation(userId, deviceId, "play_integrity");

    // Re-registration updates instead of duplicating and KEEPS the verdict.
    const second = await registerDevice({
      userId,
      deviceId,
      platform: "android",
      label: "Pixel 8",
    });
    assert.equal(second.attestationState, "play_integrity", "verdict survives re-registration");

    const rows = await db
      .select()
      .from(deviceRegistrations)
      .where(eq(deviceRegistrations.userId, userId));
    assert.equal(rows.length, 1, "no duplicate device record");
    assert.equal(rows[0].label, "Pixel 8");
    assert.ok(rows[0].lastSeenAt, "last-seen refreshed");
  });
});

test("another user cannot collide with a device id (per-user scoping)", async () => {
  await withCleanFixtures(async () => {
    const userA = await makeUser({ role: "doctor" });
    const userB = await makeUser({ role: "patient" });
    const deviceId = `dev-scope-${Date.now()}-x`;

    await registerDevice({ userId: userA, deviceId, platform: "android" });
    // B registering the SAME device id creates B's OWN record.
    await registerDevice({ userId: userB, deviceId, platform: "android" });

    const rows = await db
      .select()
      .from(deviceRegistrations)
      .where(eq(deviceRegistrations.deviceId, deviceId));
    assert.equal(rows.length, 2, "one record per (user, device) pair");
  });
});
