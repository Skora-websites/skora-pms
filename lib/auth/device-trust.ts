import "server-only";

import { headers } from "next/headers";
import { and, eq } from "drizzle-orm";

import { db } from "@/lib/db";
import { deviceRegistrations } from "@/lib/db/schema";
import { DEVICE_TRUST_MODE } from "@/lib/config";

/**
 * The device-trust layer (specs/device-trust; design D4–D7).
 *
 * ONE place decides what a request's device identity is worth: the
 * server-stored `device_registrations` record and its SERVER-VERIFIED
 * attestation state. The `X-Client-Platform` / `X-Device-ID` headers are
 * inputs for LOOKUP only — they can name a device, never confer trust
 * (forged headers simply fail to match the caller's own registered record).
 *
 * The mode (`DEVICE_TRUST_MODE`, design D6) is the explicit compatibility
 * policy for installs that cannot attest:
 *   off    — no refusal decisions (legacy behavior).
 *   audit  — unattested devices operate fully; downgrades logged (default).
 *   strict — trust-elevated operations refuse unattested devices.
 */

export type DeviceTrustMode = "off" | "audit" | "strict";
export type AttestationState = "none" | "play_integrity" | "app_attest";

/** What the server knows about the device a request claims to come from. */
export type DeviceTrustEvaluation = {
  mode: DeviceTrustMode;
  /** The sanitized header identity (lookup key only — never trust). */
  headerDeviceId: string | null;
  headerPlatform: "ios" | "android" | null;
  /** The registered record matching (caller, headerDeviceId), if any. */
  registration: {
    deviceId: string;
    platform: string;
    attestationState: AttestationState;
  } | null;
  /** Server-validated trust level: attested > registered > unregistered. */
  trustLevel: "attested" | "registered" | "unregistered";
  /** True when the request may use a trust-elevated operation. */
  trustElevated: boolean;
};

/** Sanitize a header device id to the bounded, printable form the DB stores. */
export function sanitizeDeviceId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const safe = raw.trim().replace(/[^\x20-\x7e]/g, "").slice(0, 128).trim();
  return safe.length > 0 ? safe : null;
}

/** The trust level a SERVER-VERIFIED registration record carries (pure). */
export function decideTrustLevel(
  registration: { attestationState: AttestationState } | null
): "attested" | "registered" | "unregistered" {
  if (!registration) return "unregistered";
  return registration.attestationState !== "none" ? "attested" : "registered";
}

/** Whether the mode lets this trust level use trust-elevated operations
 * (pure; design D6 — strict refuses unattested, audit/off permit). */
export function trustAllows(mode: DeviceTrustMode, level: "attested" | "registered" | "unregistered"): boolean {
  return mode === "strict" ? level === "attested" : true;
}

/**
 * Device-binding check for a bound session (pure; design D4): a session
 * bound to a registered device stays valid only while presented from that
 * device identity. strict refuses a mismatch or a headerless presentation;
 * audit/off log the downgrade and allow.
 */
export function deviceBindingAllows(
  mode: DeviceTrustMode,
  boundDeviceId: string | null,
  presentingDeviceId: string | null
): { allowed: boolean; downgraded: boolean } {
  if (!boundDeviceId) return { allowed: true, downgraded: false }; // unbound session
  if (presentingDeviceId === boundDeviceId) return { allowed: true, downgraded: false };
  return mode === "strict"
    ? { allowed: false, downgraded: true }
    : { allowed: true, downgraded: true };
}

/** The request's declared device identity — LOOKUP key only, never trust. */
export async function readDeviceIdentityHeaders(): Promise<{
  deviceId: string | null;
  platform: "ios" | "android" | null;
}> {
  const h = await headers();
  const platformRaw = h.get("x-client-platform")?.trim().toLowerCase();
  const platform = platformRaw === "ios" || platformRaw === "android" ? platformRaw : null;
  return { deviceId: sanitizeDeviceId(h.get("x-device-id")), platform };
}

/**
 * Evaluate the request's device trust for the authenticated user: match the
 * header identity against the caller's OWN registered devices, derive the
 * trust level from the SERVER-VERIFIED attestation state, and apply the mode.
 */
export async function evaluateDeviceTrust(userId: number): Promise<DeviceTrustEvaluation> {
  const { deviceId: headerDeviceId, platform: headerPlatform } =
    await readDeviceIdentityHeaders();

  let registration: DeviceTrustEvaluation["registration"] = null;
  if (headerDeviceId) {
    const [row] = await db
      .select({
        deviceId: deviceRegistrations.deviceId,
        platform: deviceRegistrations.platform,
        attestationState: deviceRegistrations.attestationState,
      })
      .from(deviceRegistrations)
      .where(
        and(
          eq(deviceRegistrations.userId, userId),
          eq(deviceRegistrations.deviceId, headerDeviceId)
        )
      )
      .limit(1);
    if (row) {
      registration = {
        deviceId: row.deviceId,
        platform: row.platform,
        attestationState: row.attestationState as AttestationState,
      };
    }
  }

  // The headers can NAME a device; only a server-verified attestation makes
  // it attested. A forged header matching nobody's registration is simply
  // an unregistered device.
  const trustLevel = decideTrustLevel(registration);

  // strict refuses unattested devices on trust-elevated operations; audit
  // and off permit them — the compatibility policy, not an accident (D6).
  const trustElevated = trustAllows(DEVICE_TRUST_MODE, trustLevel);

  return {
    mode: DEVICE_TRUST_MODE,
    headerDeviceId,
    headerPlatform,
    registration,
    trustLevel,
    trustElevated,
  };
}

/**
 * Upsert the caller's device registration (idempotent per user + device,
 * specs/device-trust). Returns the record's attestation state.
 */
export async function registerDevice(opts: {
  userId: number;
  deviceId: string;
  platform: "ios" | "android";
  label?: string | null;
}): Promise<{ attestationState: AttestationState }> {
  const deviceId = sanitizeDeviceId(opts.deviceId);
  if (!deviceId) throw new Error("Invalid device id.");
  const existing = await db
    .select({ id: deviceRegistrations.id, attestationState: deviceRegistrations.attestationState })
    .from(deviceRegistrations)
    .where(
      and(
        eq(deviceRegistrations.userId, opts.userId),
        eq(deviceRegistrations.deviceId, deviceId)
      )
    )
    .limit(1);

  const now = new Date();
  if (existing.length > 0) {
    await db
      .update(deviceRegistrations)
      .set({ lastSeenAt: now, label: opts.label ?? null, platform: opts.platform })
      .where(eq(deviceRegistrations.id, existing[0].id));
    return { attestationState: existing[0].attestationState as AttestationState };
  }

  await db.insert(deviceRegistrations).values({
    userId: opts.userId,
    deviceId,
    platform: opts.platform,
    label: opts.label ?? null,
    lastSeenAt: now,
  });
  return { attestationState: "none" };
}

/**
 * Record a server-verified attestation verdict on a registered device
 * (design D5) — called only by the verifier after the platform service
 * confirms; the client can never assert this state.
 */
export async function recordAttestation(
  userId: number,
  deviceId: string,
  state: "play_integrity" | "app_attest"
): Promise<void> {
  await db
    .update(deviceRegistrations)
    .set({ attestationState: state, attestationVerifiedAt: new Date(), lastSeenAt: new Date() })
    .where(
      and(eq(deviceRegistrations.userId, userId), eq(deviceRegistrations.deviceId, deviceId))
    );
}
