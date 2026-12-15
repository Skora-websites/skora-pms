import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { deviceRegistrations } from "../../../lib/db/schema";
import { registerDevice } from "../../auth/device-trust";
import { verifyPlayIntegrity, verifyAppAttest } from "../../integrations/device-attestation";

/**
 * Platform device attestation (specs/device-trust; change task 3.4): the
 * verifiers are env-gated OFF by default, degrade to `none` (never a hard
 * failure), and only a server-confirmed verdict touches the record.
 */

const fetchOk = (() =>
  async () =>
    new Response(
      JSON.stringify({
        // A decodable base64url verdict payload, exactly what the API returns.
        tokenPayloadExternal: Buffer.from(
          JSON.stringify({ requestDetails: { requestHash: "h" } })
        ).toString("base64url"),
      }),
      { status: 200 }
    ))();
const fetchFail = (() => async () => new Response("nope", { status: 503 }))();
const fetchBoom = (() => async () => { throw new Error("network down"); })();

test("the enforcement default is OFF — a gated-off verifier is a no-op, never an error", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser({ role: "doctor" });
    const deviceId = `dev-attest-${Date.now()}-off`;
    await registerDevice({ userId, deviceId, platform: "android" });

    // DEVICE_ATTEST_PLAY is unset in the test environment.
    const outcome = await verifyPlayIntegrity({
      userId,
      deviceId,
      integrityToken: "token",
      fetcher: fetchBoom, // must never be called
    });
    assert.equal(outcome.verified, false);
    assert.equal(outcome.reason, "disabled");

    const [row] = await db
      .select()
      .from(deviceRegistrations)
      .where(eq(deviceRegistrations.deviceId, deviceId));
    assert.equal(row?.attestationState, "none", "the record keeps 'none' while disabled");
  });
});

test("a confirmed verdict records the attestation state (server-verified only)", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser({ role: "doctor" });
    const deviceId = `dev-attest-${Date.now()}-ok`;
    await registerDevice({ userId, deviceId, platform: "android" });

    // Force the gate on for this test: flip via the same env the config reads.
    process.env.DEVICE_ATTEST_PLAY = "1";
    process.env.GOOGLE_APPLICATION_CREDENTIALS = "/tmp/fake-creds.json";
    try {
      const outcome = await verifyPlayIntegrity({
        userId,
        deviceId,
        integrityToken: "token",
        fetcher: fetchOk,
      });
      assert.equal(outcome.verified, true);

      const [row] = await db
        .select()
        .from(deviceRegistrations)
        .where(eq(deviceRegistrations.deviceId, deviceId));
      assert.equal(row?.attestationState, "play_integrity");
    } finally {
      delete process.env.DEVICE_ATTEST_PLAY;
      delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    }
  });
});

test("an invalid or failing verdict degrades to 'none', never a hard failure", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser({ role: "doctor" });
    const deviceId = `dev-attest-${Date.now()}-bad`;
    await registerDevice({ userId, deviceId, platform: "android" });

    process.env.DEVICE_ATTEST_APPLE = "1";
    process.env.APPLE_APP_ATTEST_VALIDATE_URL = "https://attest.example/validate";
    try {
      const invalid = await verifyAppAttest({
        userId,
        deviceId,
        attestationObject: "obj",
        fetcher: fetchFail,
      });
      assert.equal(invalid.verified, false);
      assert.equal(invalid.reason, "invalid-verdict");

      const serviceError = await verifyAppAttest({
        userId,
        deviceId,
        attestationObject: "obj",
        fetcher: fetchBoom,
      });
      assert.equal(serviceError.verified, false);
      assert.equal(serviceError.reason, "service-error");
    } finally {
      delete process.env.DEVICE_ATTEST_APPLE;
      delete process.env.APPLE_APP_ATTEST_VALIDATE_URL;
    }

    const [row] = await db
      .select()
      .from(deviceRegistrations)
      .where(eq(deviceRegistrations.deviceId, deviceId));
    assert.equal(row?.attestationState, "none");
  });
});

test("stale/absent client material is refused before any verifier call", async () => {
  const missing = await verifyPlayIntegrity({
    userId: 1,
    deviceId: "",
    integrityToken: "",
    fetcher: fetchBoom,
  });
  assert.equal(missing.verified, false);
  assert.equal(missing.reason, "invalid-verdict");
});
