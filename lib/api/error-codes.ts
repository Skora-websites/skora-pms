/**
 * Stable machine-readable error codes for every SkoraCare API surface.
 *
 * Contract (specs/api-platform):
 *  - Every error response carries `code` from this registry — no route ever
 *    invents an ad-hoc code string.
 *  - Codes are STABLE identifiers: a code's meaning never changes across
 *    releases. When semantics would change, a NEW code is introduced and the
 *    old one deprecated (kept valid, documented as deprecated).
 *  - Clients must treat unknown codes as "fall back to the human `error`
 *    message" — that is the compatibility rule the mobile envelope parser
 *    implements, which is what lets codes be added freely.
 *
 * The legacy wire format keeps `{ "error": "<human message>" }` as its only
 * required field; `code` + `requestId` are additive (design D1).
 */

/** Every stable error code. Never rename a value; only append. */
export const ERROR_CODES = [
  // ── Cross-cutting classes ──────────────────────────────────────────
  "VALIDATION_FAILED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "INTERNAL",

  // ── Authorization (specs/authz-core) ──────────────────────
  /** The caller's role holds no authority over this area/operation. */
  "AUTHZ_ROLE_DENIED",
  /** The caller's role is fine but the object lies outside their resolved scope. */
  "AUTHZ_SCOPE_DENIED",
  /** The write is allowed but the payload carries a field this caller may not set. */
  "AUTHZ_FIELD_DENIED",

  // ── Idempotency ────────────────────────────────────────────────────
  /** Same idempotency key replayed with a different payload. */
  "IDEMPOTENCY_CONFLICT",
  /** Same idempotency key + payload replayed — stored response returned. */
  "IDEMPOTENCY_REPLAYED",

  // ── SOS / emergency dispatch ───────────────────────────────────────
  /** The patient already has an active SOS request. */
  "SOS_ACTIVE_EXISTS",
  /** The SOS request cannot move to the requested state (taken, expired, …). */
  "SOS_STATE_REJECTED",
  /** The SOS request (or its offer/case) does not exist for this actor. */
  "SOS_NOT_FOUND",
  /** Device attestation / OTP verification for the emergency flow failed. */
  "SOS_VERIFICATION_FAILED",

  // ── Appointments ───────────────────────────────────────────────────
  /** The requested slot is no longer free (double-book guard). */
  "APPOINTMENT_SLOT_TAKEN",
  /** The appointment cannot move to the requested state. */
  "APPOINTMENT_STATE_REJECTED",

  // ── Billing / money ────────────────────────────────────────────────
  /** Billing payload violates the domain invariants (totals, GST, items). */
  "BILLING_INVALID",
  /** A ledger posting would violate financial integrity (unbalanced, closed period). */
  "BILLING_LEDGER_REJECTED",

  // ── Certificates ───────────────────────────────────────────────────
  /** The certificate cannot be issued/signed in its current state. */
  "CERTIFICATE_NOT_ISSUABLE",

  // ── Subscriptions / packages ───────────────────────────────────────
  /** The practice's trial or paid access has expired (module-gated areas). */
  "SUBSCRIPTION_EXPIRED",

  // ── AI services ───────────────────────────────────────────────────
  /** The caller exhausted their daily usage quota for this AI feature. */
  "AI_QUOTA_EXCEEDED",
  /** The upstream AI provider failed or timed out within the bounded retry budget. */
  "AI_PROVIDER_UNAVAILABLE",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/** The HTTP status each code maps to when a caller does not override it. */
export const ERROR_STATUS: Record<ErrorCode, number> = {
  VALIDATION_FAILED: 400,
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  INTERNAL: 500,
  IDEMPOTENCY_CONFLICT: 409,
  IDEMPOTENCY_REPLAYED: 200,
  SOS_ACTIVE_EXISTS: 409,
  SOS_STATE_REJECTED: 409,
  SOS_NOT_FOUND: 404,
  SOS_VERIFICATION_FAILED: 403,
  AUTHZ_ROLE_DENIED: 403,
  AUTHZ_SCOPE_DENIED: 404,
  AUTHZ_FIELD_DENIED: 403,
  APPOINTMENT_SLOT_TAKEN: 409,
  APPOINTMENT_STATE_REJECTED: 409,
  BILLING_INVALID: 400,
  BILLING_LEDGER_REJECTED: 409,
  CERTIFICATE_NOT_ISSUABLE: 409,
  SUBSCRIPTION_EXPIRED: 403,
  AI_QUOTA_EXCEEDED: 429,
  AI_PROVIDER_UNAVAILABLE: 503,
};

/** Type guard: is this string one of the registry's codes? */
export function isErrorCode(value: unknown): value is ErrorCode {
  return typeof value === "string" && (ERROR_CODES as readonly string[]).includes(value);
}

/** Map an HTTP status to the coarse cross-cutting code of that class. */
export function codeForStatus(status: number): ErrorCode {
  switch (status) {
    case 400:
      return "VALIDATION_FAILED";
    case 401:
      return "UNAUTHENTICATED";
    case 403:
      return "FORBIDDEN";
    case 404:
      return "NOT_FOUND";
    case 409:
      return "CONFLICT";
    case 429:
      return "RATE_LIMITED";
    default:
      return "INTERNAL";
  }
}
