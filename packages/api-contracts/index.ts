/**
 * @skoracare/api-contracts — the single source of truth for the shared
 * `/api/v1/**` REST layer consumed by BOTH the Next.js web app and the
 * React Native mobile app.
 *
 * This file MUST stay dependency-free (no drizzle, no server-only, no zod):
 * `npm run sync:contracts` in skoracare_old copies it verbatim to
 * skora-mobile/src/api-contracts.ts, where the RN compiler type-checks it.
 * Anything that needs a server import belongs in `lib/crud/registry.ts`, not
 * here.
 *
 * Envelope: success `200 { "data": … }`, failure `{ "error": "<message>" }`
 * with a meaningful status — the same contract the `/api/mobile/**`
 * namespace already uses, so both clients share one response parser.
 *
 * Failure bodies additionally carry a machine-readable `code` and the
 * request correlation id (`requestId`) — additive, see `ApiErrorBody` below.
 */

// ── Response envelope ──────────────────────────────────────────────────────

export type ApiOk<T> = { data: T };
/** Legacy failure shape; the additive fields arrive with the kernel. */
export type ApiErr = { error: string; code?: ErrorCode; requestId?: string };

// ── Entities ───────────────────────────────────────────────────────────────
/**
 * Every domain entity exposed through the generic CRUD layer. Mirrors the
 * registry in `lib/crud/registry.ts` — the route handlers 404 for any name
 * not registered there, so this list is the client-facing contract and the
 * registry is the server-facing enforcement of the same set.
 *
 * Deliberately EXCLUDED (internal/sensitive, never exposed generically):
 * sessions, cache, cacheLocks, jobs, jobBatches, failedJobs,
 * passwordResetTokens, registrationOtps, personalAccessTokens, auditLogs,
 * deviceTokens, pushSubscriptions, mailSettings, permissions, roles,
 * modelHasPermissions, modelHasRoles, roleHasPermissions.
 */
export const ENTITY_NAMES = [
  "users",
  "notifications",
  "companySettings",
  "appointments",
  "symptoms",
  "examinations",
  "diagnoses",
  "labTests",
  "medicines",
  "doctorClinics",
  "doctorSchedules",
  "clinicDoctors",
  "categories",
  "blogs",
  "blogImages",
  "incomeTypes",
  "expenseTypes",
  "billings",
  "ledgerTransactions",
  "transactions",
  "vendors",
  "tests",
  "testBookings",
  "testBookingTest",
  "billingTypes",
  "chatRooms",
  "messages",
  "userChatSettings",
  "favorites",
  "consultations",
  "followUpReminders",
  "consultationSymptoms",
  "consultationExaminations",
  "consultationDiagnoses",
  "consultationLabTests",
  "consultationMedications",
  "consultationPrescriptionUploads",
  "appointmentConsultConsents",
  "supportTickets",
  "supportVideos",
  "supportTicketMessages",
  "staffAttendances",
  "landingSections",
  "landingItems",
  "leads",
  "businessRegistrations",
  "sosRequests",
  "sosOffers",
  "sosSettings",
  "sosCases",
  "businesses",
  "businessClinics",
  "clinicManagers",
  "receptionistClinics",
  "prescriptionRefillRequests",
  "billingLineItems",
  "patientMessages",
  "patientInsurancePolicies",
  "patientInsuranceClaims",
  "patientVitals",
  "patientFamilyMembers",
  "medicalCertificates",
  "packagePayments",
  "doctorConsultPdfs",
  "clinicAssets",
  "assetMaintenanceLogs",
] as const;

export type EntityName = (typeof ENTITY_NAMES)[number];

// ── CRUD operations ────────────────────────────────────────────────────────

export type CrudOp = "list" | "get" | "create" | "update" | "delete";

/** Query params accepted by `GET /api/v1/:entity`. */
export type ListQuery = {
  page?: number;
  pageSize?: number;
  /** Free-text search across the entity's registered search columns. */
  q?: string;
  /** Column name (camelCase JS key) — must be in the entity's sort whitelist. */
  sort?: string;
  order?: "asc" | "desc";
  /** Exact-match filters: `?doctorId=3&status=pending` (whitelisted columns only). */
  filters?: Record<string, string | number>;
};

/** Paginated list payload. */
export type ListResult<Row = Record<string, unknown>> = {
  rows: Row[];
  total: number;
  page: number;
  pageSize: number;
};

/** Optional optimistic-concurrency guard sent on PUT/PATCH. */
export type ConcurrencyGuard = {
  /** ISO timestamp previously read for this row; 409 when it changed. */
  expectedUpdatedAt?: string;
};

// ── Error envelope + stable codes (specs/api-platform) ─────────────

/**
 * The machine-readable error codes every failure response carries, next to
 * the legacy human `error` string. MUST stay in lockstep with the backend
 * registry `lib/api/error-codes.ts` — a backend unit test asserts parity, so
 * adding a code on one side without the other fails the suite. Clients must
 * treat an unknown code as "fall back to the `error` message".
 */
export const ERROR_CODES = [
  "VALIDATION_FAILED",
  "UNAUTHENTICATED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "INTERNAL",
  "AUTHZ_ROLE_DENIED",
  "AUTHZ_SCOPE_DENIED",
  "AUTHZ_FIELD_DENIED",
  "IDEMPOTENCY_CONFLICT",
  "IDEMPOTENCY_REPLAYED",
  "SOS_ACTIVE_EXISTS",
  "SOS_STATE_REJECTED",
  "SOS_NOT_FOUND",
  "SOS_VERIFICATION_FAILED",
  "APPOINTMENT_SLOT_TAKEN",
  "APPOINTMENT_STATE_REJECTED",
  "BILLING_INVALID",
  "BILLING_LEDGER_REJECTED",
  "CERTIFICATE_NOT_ISSUABLE",
  "SUBSCRIPTION_EXPIRED",
  "AI_QUOTA_EXCEEDED",
  "AI_PROVIDER_UNAVAILABLE",
] as const;

export type ErrorCode = (typeof ERROR_CODES)[number];

/**
 * Failure body: legacy `error` is unchanged; `code` + `requestId` are
 * additive. `details` rides along ONLY on VALIDATION_FAILED (per-field
 * zod issues).
 */
export type ApiErrorBody = {
  error: string;
  code: ErrorCode;
  requestId: string;
  details?: { path: string; message: string }[];
};

/**
 * Pagination metadata under the success envelope.
 *
 * `PageMeta` — offset-style lists (page/pageSize/total).
 * `CursorMeta` — keyset-cursor streams (chat, notifications, audit, SOS
 * history, ticket messages): opaque cursor + hasMore; absent cursor means end.
 */
export type PageMeta = { page: number; pageSize: number; total: number };
export type CursorMeta = { nextCursor: string | null; hasMore: boolean };

/** Success envelope carrying optional pagination meta. */
export type ApiOkMeta<T> = { data: T; meta?: PageMeta | CursorMeta };

// ── Mobile-consumed response surfaces (SOS / appointments / billing) ─────

/** POST /api/mobile/patient/sos/trigger → `{ data }`. */
export type SosTriggerResponse = { requestId: number };

/** POST /api/mobile/doctor/sos/{id}/accept → `{ data }` (otp issued once). */
export type SosAcceptResponse = { accepted: true; otp: string; etaMinutes: number | null };

/** POST /api/mobile/doctor/sos/{id}/arrived → `{ data }`. */
export type SosArrivedResponse = { arrived: true };

/** POST /api/mobile/doctor/sos/{id}/complete → `{ data }`. */
export type SosCompleteResponse = { completed: true };

/** POST /api/mobile/doctor/sos/{id}/decline → `{ data }`. */
export type SosDeclineResponse = { declined: true };

/** POST /api/mobile/doctor/sos/{id}/verify-otp → `{ data }`. */
export type SosOtpVerifyResponse = { verified: true };

/** POST /api/mobile/doctor/sos/location → `{ data }`. */
export type SosLocationUpdateResponse = { updated: true };

/** POST /api/mobile/patient/sos/{id}/cancel → `{ data }`. */
export type SosCancelResponse = { cancelled: true };

/** The patient's live SOS tracker (GET /api/mobile/patient/sos/status/{id}).
 * Status vocabulary follows the `sosRequests.status` column; coordinate and
 * money fields arrive as numbers (the route coerces the varchar columns). */
export type SosTrackerResponse = {
  id: number;
  status: string;
  complaint: string | null;
  createdAt: string;
  patientLatitude: number | null;
  patientLongitude: number | null;
  doctor: {
    name: string | null;
    /** Masked — the raw number never leaves the server (remediation S6). */
    phone: string | null;
    liveLatitude: number | null;
    liveLongitude: number | null;
    lastSeenAt: string | null;
    caseStatus: string | null;
  } | null;
  etaMinutes: number | null;
  distanceKm: string | null;
  arrivedAt: string | null;
  otpVerifiedAt: string | null;
  rating: number | null;
  billingId: number | null;
  fare: number | null;
  /** Present only once a doctor has claimed the case. */
  otp?: string;
  maskedCallAvailable: boolean;
};

/** One row of GET /api/mobile/patient/appointments (mirrors
 * `getPatientAppointments`'s select — lib/queries/patient.ts). */
export type PatientAppointmentRow = {
  id: number;
  date: string;
  time: string;
  caseType: string | null;
  status: string;
  doctorId: number;
  doctorName: string;
  doctorQualification: string | null;
  patientString: string | null;
  remarks: string | null;
  clinicId: number | null;
  clinicName: string | null;
  clinicAddress: string | null;
  clinicPhone: string | null;
  clinicLatitude: string | null;
  clinicLongitude: string | null;
  consentType: string | null;
  consentValue: string | null;
  isConsentAccepted: boolean;
};

/** One row of the doctor panel's practice appointment list (mirrors
 * `AppointmentRow` — lib/queries/doctor.ts). */
export type PracticeAppointmentRow = {
  id: number;
  date: string;
  time: string;
  caseType: string;
  status: string;
  consentType: string | null;
  consentFile: string | null;
  patientId: number | null;
  patientName: string;
  patientString: string | null;
  mobileNumber: string | null;
  patientPhone: string | null;
  bloodGroup: string | null;
  bp: string | null;
  weight: string | null;
  height: string | null;
  remarks: string | null;
  note: string | null;
  patientAddress?: string | null;
  patientStreetAddress?: string | null;
  patientCity?: string | null;
  patientLatitude?: string | number | null;
  patientLongitude?: string | number | null;
  patientAllergies?: string | null;
};

/** GET /api/mobile/doctor/appointments → `{ data }` (page-clamped list). */
export type PracticeAppointmentsResponse = {
  rows: PracticeAppointmentRow[];
  hasMore: boolean;
  page: number;
};

/** One row of GET /api/mobile/patient/bills (mirrors `getPatientBills` —
 * lib/queries/patient.ts). Money columns are decimal-as-string over JSON. */
export type PatientBillRow = {
  id: number;
  billNumber: string;
  totalAmount: string;
  receivedAmount: string;
  pendingAmount: string;
  paymentMethod: string | null;
  status: string;
  billDate: string;
  notes: string | null;
  doctorName: string;
  billingTypeName: string | null;
};

/** One row of GET /api/mobile/doctor/billing's `bills` (mirrors
 * `getBillingOverview`'s select — lib/queries/doctor.ts). */
export type PracticeBillRow = {
  id: number;
  billNumber: string;
  patientId: number | null;
  billingTypeId: number | null;
  totalAmount: string;
  receivedAmount: string;
  pendingAmount: string;
  paymentMethod: string | null;
  status: string;
  notes: string | null;
  billDate: string;
  createdAt: string;
  patientName: string | null;
};

/** GET /api/mobile/doctor/billing → `{ data }`. */
export type PracticeBillingOverviewResponse = {
  bills: PracticeBillRow[];
  billingTypes: Record<string, unknown>[];
  patients: Record<string, unknown>[];
};

// ── Session management (specs/session-lifecycle) ──────────────────────

/** One row of the account's active-session list. */
export type AccountSession = {
  id: string;
  isCurrent: boolean;
  deviceLabel: string;
  platform: string | null;
  ipAddress: string | null;
  lastActivity: number;
  issuedAt: number | null;
};

/** GET /api/mobile/session/sessions → `{ data }`. */
export type AccountSessionsResponse = {
  currentSessionId: string | null;
  sessions: AccountSession[];
};

/** DELETE /api/mobile/session/sessions/{id} → `{ data }`. */
export type SessionRevokeResponse = { revoked: true; sessionId: string };

/** Server-validated device trust level (specs/device-trust): derived from
 * the registered record's SERVER-VERIFIED attestation state, never from a
 * client header. */
export type DeviceTrustLevel = "attested" | "registered" | "unregistered";

/** POST /api/mobile/devices/register → `{ data }`. */
export type DeviceRegistrationResponse = {
  registered: true;
  deviceId: string;
  attestationState: "none" | "play_integrity" | "app_attest";
};

// ── Authorization / UI parity (specs/ui-permission-parity) ────────────

/** One capability area's granted operations (generated from the SAME matrix
 * the enforcement layer reads — specs/ui-permission-parity). */
export type PermissionAreaAnswer = {
  area: string;
  operations: string[];
};

/** One cross-clinic share grant as the patient/doctor share surfaces see it
 * (specs/tenant-isolation). */
export type ShareGrantView = {
  id: number;
  status: "active" | "expired" | "revoked" | "pending_consent";
  basis: "consent" | "emergency";
  categories: string[];
  validFrom: string;
  validUntil: string;
};

/** GET /api/mobile/record-shares → `{ data }`. */
export type ShareGrantsResponse = { grants: ShareGrantView[] };

/** PATCH /api/mobile/record-shares — the patient's consent decision. */
export type ShareDecision = "consent" | "decline";

/** One caregiver grant as the patient's management surface sees it. */
export type CaregiverGrantView = {
  guardianUserId: number;
  guardianName: string | null;
  guardianEmail: string | null;
  categories: string[];
  status: "active" | "revoked";
  grantedAt: string;
};

/** GET /api/mobile/patient/caregivers → `{ data }`. */
export type CaregiverGrantsResponse = { grants: CaregiverGrantView[] };

/** GET /api/mobile/me/permissions → `{ data }`. */
export type MyPermissionsResponse = {
  role: string;
  areas: PermissionAreaAnswer[];
};

// ── Sync ───────────────────────────────────────────────────────────────

/** `GET /api/v1/:entity/changes?since=<ISO>` — incremental pull. */
export type ChangesResult<Row = Record<string, unknown>> = {
  rows: Row[];
  /** Pass back as `since` on the next pull. */
  nextCursor: string;
};

/** One fan-out change event (Redis pub/sub → SSE for web; changes-poll + push nudge for mobile). */
export type ChangeEvent = {
  entity: EntityName;
  op: Exclude<CrudOp, "list" | "get">;
  id: number;
  /** ISO timestamp of the write. */
  at: string;
  /** Server that produced it (multi-instance debugging). */
  instance?: string;
};

// ── AI services ───────────────────────────────────────────────────────────

/** POST /api/mobile/ai/tts — synthesized speech for the voice briefing. */
export type AiTtsResponse = {
  /** Base64-encoded audio in the format named by `mimeType`. */
  audioBase64: string;
  mimeType: string;
  /** The provider model that produced the audio (of the configured sweep list). */
  model: string;
};

/** Structured refusal when the caller exhausted their daily synthesis quota
 *  (the reset date rides in the human `error` message — the kernel carries
 *  `details` only for validation-class errors). */
export type AiQuotaExceededError = {
  error: string;
  code: "AI_QUOTA_EXCEEDED";
};

// ── Endpoints (the full wire surface) ─────────────────────────────────────────
//
//   GET    /api/v1/:entity              list (page, pageSize, q, sort, order, filters)
//   POST   /api/v1/:entity              create  (body = insert payload)
//   GET    /api/v1/:entity/:id          read one
//   PUT    /api/v1/:entity/:id          update  (body may carry expectedUpdatedAt)
//   DELETE /api/v1/:entity/:id          delete
//   GET    /api/v1/:entity/changes      incremental pull (?since=ISO)
//   GET    /api/v1/events               SSE stream of ChangeEvent (web)
//
// Auth: the existing `skora_session` cookie (web: automatic same-origin;
// mobile: captured from login Set-Cookie and attached explicitly, exactly as
// /api/mobile does today). Role/permission checks are per-entity, per-op —
// enforced server-side in the registry, never by the client.
