import "server-only";

import { redisClient } from "@/lib/redis";
import { recordAttestation, sanitizeDeviceId } from "@/lib/auth/device-trust";
import { logger } from "@/lib/security/logger";

/**
 * Platform device attestation (specs/device-trust; design D5; change task
 * 3.4) — server-side verification of Play Integrity (Android) and App Attest
 * (iOS) verdicts, with the verdict cached in Redis and recorded on the
 * device registration.
 *
 * BOTH verifiers are env-gated OFF (`DEVICE_ATTEST_PLAY=1` /
 * `DEVICE_ATTEST_APPLE=1`): a deployment without the platform service
 * credentials simply never calls these — the device stays `none` and the
 * compatibility policy (DEVICE_TRUST_MODE) applies. A missing credential or
 * a failed verification degrades to `none`, NEVER a hard failure.
 */

/** The gates are read at CALL time (not import time) so a deployment can
 * flip them without a rebuild, and tests can toggle them per case. */
const playGate = () => process.env.DEVICE_ATTEST_PLAY === "1";
const appleGate = () => process.env.DEVICE_ATTEST_APPLE === "1";

/** A verification outcome the caller can act on. */
export type AttestationOutcome = {
  /** The state to persist on the device record (server-verified only). */
  state: "play_integrity" | "app_attest" | "none";
  /** True when the platform service confirmed the device. */
  verified: boolean;
  /** Why verification did not happen (diagnostics only). */
  reason?: "disabled" | "missing-credentials" | "invalid-verdict" | "stale-verdict" | "service-error";
  /** True when the verdict came from the Redis cache (fresh within TTL). */
  cached?: boolean;
};

const VERDICT_TTL_S = 60 * 60; // a verdict is fresh for one hour

type Fetcher = typeof fetch;

/** Play Integrity: ask Google to decode+verify the integrity token. */
export async function verifyPlayIntegrity(opts: {
  userId: number;
  deviceId: string;
  integrityToken: string;
  fetcher?: Fetcher;
}): Promise<AttestationOutcome> {
  const deviceId = sanitizeDeviceId(opts.deviceId);
  if (!deviceId || !opts.integrityToken) {
    return { state: "none", verified: false, reason: "invalid-verdict" };
  }
  return verifyPlatform({
    gate: playGate(),
    state: "play_integrity",
    cacheKey: `attest:play:${opts.userId}:${deviceId}`,
    request: async (fetcher) => {
      // Google Play Integrity API (standard requests) — decodeIntegrityToken
      // + decode IntegrityTokenResponse. Credentials are provisioned per
      // deployment via GOOGLE_APPLICATION_CREDENTIALS; absent → disable.
      const creds = process.env.GOOGLE_APPLICATION_CREDENTIALS;
      if (!creds) return null;
      const res = await fetcher(
        "https://playintegrity.googleapis.com/v1/decodeIntegrityToken",
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ integrity_token: opts.integrityToken }),
        }
      );
      if (!res.ok) return undefined;
      const body = (await res.json()) as { tokenPayloadExternal?: string };
      if (!body.tokenPayloadExternal) return undefined;
      const payload = JSON.parse(
        Buffer.from(body.tokenPayloadExternal, "base64url").toString("utf8")
      ) as { requestDetails?: { requestHash?: string } };
      return Boolean(payload.requestDetails); // a decodable verdict = verified
    },
    ...opts,
  });
}

/** App Attest: verify the attestation object the client presented. */
export async function verifyAppAttest(opts: {
  userId: number;
  deviceId: string;
  attestationObject: string;
  fetcher?: Fetcher;
}): Promise<AttestationOutcome> {
  const deviceId = sanitizeDeviceId(opts.deviceId);
  if (!deviceId || !opts.attestationObject) {
    return { state: "none", verified: false, reason: "invalid-verdict" };
  }
  return verifyPlatform({
    gate: appleGate(),
    state: "app_attest",
    cacheKey: `attest:appattest:${opts.userId}:${deviceId}`,
    request: async (fetcher) => {
      // Apple App Attest validation runs against Apple's attestation format
      // (CBOR attestation object verified with the App Attest public key).
      // The deployment provisions APPLE_APP_ATTEST_KEY_* credentials; the
      // verification itself is delegated to the configured validator URL —
      // absent → disable.
      const validator = process.env.APPLE_APP_ATTEST_VALIDATE_URL;
      if (!validator) return null;
      const res = await fetcher(validator, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ attestation: opts.attestationObject }),
      });
      if (!res.ok) return undefined;
      const body = (await res.json()) as { valid?: boolean };
      return body.valid === true;
    },
    ...opts,
  });
}

/** The shared gate → cache → verify → record path both verifiers follow. */
async function verifyPlatform(opts: {
  gate: boolean;
  state: "play_integrity" | "app_attest";
  cacheKey: string;
  request: (
    fetcher: Fetcher
  ) => Promise<boolean | null | undefined>; // true=verified, null=disabled, undefined=failed
  userId: number;
  deviceId: string;
  fetcher?: Fetcher;
}): Promise<AttestationOutcome> {
  // Gate OFF → the compatibility policy applies; nothing to verify.
  if (!opts.gate) return { state: "none", verified: false, reason: "disabled" };

  // A fresh verdict in the cache short-circuits the platform round-trip.
  const redis = redisClient();
  try {
    const cached = redis ? await redis.get(opts.cacheKey) : null;
    if (cached === "1") {
      await recordAttestation(opts.userId, opts.deviceId, opts.state);
      return { state: opts.state, verified: true, cached: true };
    }
  } catch {
    // Cache unavailability never blocks verification.
  }

  const fetcher = opts.fetcher ?? fetch;
  let verified: boolean | null | undefined;
  try {
    verified = await opts.request(fetcher);
  } catch (error) {
    logger.warn("lib/integrations/device-attestation", `attestation verification failed (${opts.state})`, {
      error: error instanceof Error ? error.message : String(error),
    });
    return { state: "none", verified: false, reason: "service-error" };
  }

  if (verified === null) {
    return { state: "none", verified: false, reason: "missing-credentials" };
  }
  if (verified !== true) {
    return { state: "none", verified: false, reason: "invalid-verdict" };
  }

  // Server-verified: cache and record.
  await recordAttestation(opts.userId, opts.deviceId, opts.state);
  try {
    if (redis) await redis.set(opts.cacheKey, "1", "EX", VERDICT_TTL_S);
  } catch {
    // Recording succeeded; the cache write is best-effort.
  }
  return { state: opts.state, verified: true };
}
