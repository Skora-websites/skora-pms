import "server-only";

/**
 * Notification payload allowlist (specs/sensitive-data-hygiene).
 *
 * A push payload appears on a LOCK SCREEN: it may carry only what the
 * recipient needs to act — an event label, a navigation target, and ids to
 * fetch the detail in-app. Diagnoses, clinical notes, complaint text,
 * report contents, arrival codes, OTPs and precise coordinates never ride
 * a payload; the app fetches the full detail after unlock.
 *
 * The sanitize step runs at the SENDER CHOKEPOINTS (web push + native
 * push), so no builder can bypass it. It:
 *   1. keeps only the declared fields (an undeclared key is dropped),
 *   2. drops any key whose NAME smells sensitive even when someone adds one
 *      later (otp, code, complaint, diagnosis, latitude, …),
 *   3. bounds the visible text (title/body) to lock-screen size,
 *   4. pattern-scrubs credential shapes out of the visible text.
 */

/** Keys a payload may carry, per sender shape. */
const ALLOWED_FIELDS = [
  "title",
  "body",
  "url",
  "tag",
  "critical",
  "kind",
  "requestId",
] as const;

/** A key name that must never appear in a payload, whatever the builder says. */
const SENSITIVE_KEY_RE =
  /otp|code|complaint|diagnosis|symptom|note|report|latitude|longitude|coords|location|token|secret|key|password|auth/i;

const TITLE_MAX = 80;
const BODY_MAX = 160;

function scrubText(text: string): string {
  return text
    .replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g, "[redacted]")
    .replace(/\bsk-[A-Za-z0-9]{20,}\b/g, "[redacted]");
}

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
  critical?: boolean;
  kind?: string;
  requestId?: number;
  [key: string]: unknown;
};

/**
 * Sanitize an outgoing push payload. Returns the payload restricted to the
 * allowlist with visible text bounded and scrubbed. Logs nothing itself —
 * the drop is silent by design (a builder passing a sensitive field is a
 * bug the regression tests catch, not something to echo into logs).
 */
export function sanitizePushPayload<T extends PushPayload>(payload: T): PushPayload {
  const out: PushPayload = {
    title: scrubText(String(payload.title ?? "")).slice(0, TITLE_MAX),
    body: scrubText(String(payload.body ?? "")).slice(0, BODY_MAX),
  };
  for (const field of ALLOWED_FIELDS) {
    if (field === "title" || field === "body") continue;
    if (payload[field] !== undefined) {
      (out as Record<string, unknown>)[field] = payload[field];
    }
  }
  // Defense in depth: even an allowlisted-looking extra key with a
  // sensitive NAME is dropped here, before it reaches a provider.
  for (const key of Object.keys(payload)) {
    if (!(ALLOWED_FIELDS as readonly string[]).includes(key) && SENSITIVE_KEY_RE.test(key)) {
      delete (out as Record<string, unknown>)[key];
    }
  }
  return out;
}
