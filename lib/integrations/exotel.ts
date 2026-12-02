import "server-only";

/**
 * Exotel masked voice bridge (remediation S6, spec Flow 4.2).
 *
 * SEAM PATTERN — mirrors lib/dispatch/eta.ts and lib/integrations/whatsapp:
 * the emergency flow must never BLOCK on (or break because of) a third
 * party, and an unconfigured deployment must degrade loudly but safely.
 *
 * How the bridge works (Exotel "lead" call, two-legged):
 *   1. Exotel first calls PARTY A (the requester) on their real number.
 *   2. When A answers, Exotel dials PARTY B and bridges the two legs.
 *   3. Both parties see only the EXOTEL_CALLER_ID virtual number — neither
 *      ever sees the other's real number, which is the entire point.
 *
 * Configuration (all required, none set today):
 *   EXOTEL_ACCOUNT_SID   Exotel account sid
 *   EXOTEL_API_KEY       API key id
 *   EXOTEL_API_TOKEN     API token
 *   EXOTEL_CALLER_ID     the Exotel (virtual) number both parties see
 *
 * Until those are set, `isExotelConfigured()` is false and every call
 * request answers 503 MASKED_CALL_UNAVAILABLE — the UI shows "call your
 * doctor" only when the server reports the bridge as available.
 */

/** Mask a phone for logs/audit: keep nothing but the last 4 digits. */
export function maskPhone(phone: string | null | undefined): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "••••";
  return `•••••${digits.slice(-4)}`;
}

export type MaskedCallResult =
  | { ok: true; callSid: string }
  | { ok: false; reason: "not-configured" | "api-error" | "invalid-number" };

/** True when the deployment has Exotel credentials — gates the UI affordance. */
export function isExotelConfigured(): boolean {
  return Boolean(
    process.env.EXOTEL_ACCOUNT_SID?.trim() &&
      process.env.EXOTEL_API_KEY?.trim() &&
      process.env.EXOTEL_API_TOKEN?.trim() &&
      process.env.EXOTEL_CALLER_ID?.trim()
  );
}

/** E.164-ish sanity: 10-15 digits after stripping non-digits. */
function normalisePhone(phone: string): string | null {
  const digits = phone.replace(/\D/g, "");
  return digits.length >= 10 && digits.length <= 15 ? digits : null;
}

const EXOTEL_TIMEOUT_MS = 10_000;

/**
 * Bridge a call between two real numbers. Neither number appears in the
 * return value or in logs — the caller records the sid on the case row.
 */
export async function createMaskedCall(
  partyAPhone: string,
  partyBPhone: string
): Promise<MaskedCallResult> {
  if (!isExotelConfigured()) return { ok: false, reason: "not-configured" };

  const a = normalisePhone(partyAPhone);
  const b = normalisePhone(partyBPhone);
  if (!a || !b) return { ok: false, reason: "invalid-number" };

  const sid = process.env.EXOTEL_ACCOUNT_SID!.trim();
  const url = `https://api.exotel.com/v1/Accounts/${sid}/Calls/connect.json`;
  const auth = Buffer.from(
    `${process.env.EXOTEL_API_KEY!.trim()}:${process.env.EXOTEL_API_TOKEN!.trim()}`
  ).toString("base64");
  const callerId = process.env.EXOTEL_CALLER_ID!.trim();

  // Form-encoded — Exotel's connect endpoint is form POST, not JSON.
  const body = new URLSearchParams({
    From: a,
    To: b,
    CallerId: callerId,
    CallType: "lead",
  });

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Basic ${auth}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
      signal: AbortSignal.timeout(EXOTEL_TIMEOUT_MS),
    });
    if (!res.ok) {
      // Log the status, never the numbers or the auth header.
      console.error(`[exotel] connect failed: HTTP ${res.status}`);
      return { ok: false, reason: "api-error" };
    }
    const data = (await res.json()) as { Call?: { Sid?: string } };
    const callSid = data?.Call?.Sid;
    if (!callSid) {
      console.error("[exotel] connect returned no Call.Sid");
      return { ok: false, reason: "api-error" };
    }
    return { ok: true, callSid };
  } catch (err) {
    console.error(
      "[exotel] connect threw:",
      err instanceof Error ? err.message : err
    );
    return { ok: false, reason: "api-error" };
  }
}
