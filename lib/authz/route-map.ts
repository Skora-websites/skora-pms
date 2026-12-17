import "server-only";

import type { CapabilityArea } from "./matrix";

/**
 * THE ROUTE MAP (specs/authz-enforcement-coverage; design D2) — every API
 * route's authorization classification in one auditable table.
 *
 *   public      no session by design; each entry carries its justification
 *   integration API-token authenticated (cron, partner feeds) — not session-area
 *   crud        the generic CRUD surface; the engine enforces per-entity
 *               authority from the matrix (specs/authz-enforcement-coverage)
 *   area        a capability area — the route MUST reach the decision
 *               function through lib/authz/http (authorizeFloor for lists,
 *               authorizeObject for addressed records)
 *
 * The audit test (app/api/__tests__/route-audit.test.ts) walks every
 * app/api route file and fails CI when a route is missing here (a
 * forgotten guard), when a stale entry lingers, or — once
 * ROUTE_AUDIT_ENFORCES_MIGRATION flips to true — when an `area` route has
 * not migrated onto the wrapper.
 */

export type RouteAuth =
  | { kind: "public"; justification: string }
  | { kind: "integration"; justification: string }
  | { kind: "crud" }
  | { kind: "area"; area: CapabilityArea };

/** ENFORCED: every area route must reach the decision function (specs/authz-enforcement-coverage). */
export const ROUTE_AUDIT_ENFORCES_MIGRATION = true;

export const ROUTE_MAP: Record<string, RouteAuth> = {
  "consents/[slug]/file": { kind: "public", justification: "TTL'd consent bearer link (documented slug-bearer exception): serves ACCEPTED consents only within the consent TTL, authorized by the unguessable slug the patient signed." },
  "cron/expire-sos": { kind: "integration", justification: "Scheduled dispatch sweeps; authenticated by the cron API token (lib/auth/api-token)." },
  "doctor/appointments/export": { kind: "area", area: "appointments" },
  "doctor/available-slots": { kind: "area", area: "schedule" },
  "doctor/billing/[id]/pdf": { kind: "area", area: "billing" },
  "doctor/clinic-logo/[id]": { kind: "area", area: "business-settings" },
  "doctor/consult-pdf": { kind: "area", area: "consultations" },
  "doctor/home-visits/patient-details/[id]": { kind: "area", area: "home-visits" },
  "doctor/income-expense/[id]/file": { kind: "area", area: "ledger" },
  "doctor/income-expense/export": { kind: "area", area: "ledger" },
  "doctor/patients/[id]/photo": { kind: "area", area: "patients" },
  "doctor/patients/export": { kind: "area", area: "patients" },
  "doctor/profile/photo": { kind: "area", area: "profile" },
  "doctor/profile/signature": { kind: "area", area: "profile" },
  "doctor/sos/status": { kind: "area", area: "sos" },
  "doctor/sos/stream": { kind: "area", area: "sos" },
  "doctor/staff/[id]/permissions": { kind: "area", area: "staff-admin" },
  "doctor/staff/attendance": { kind: "area", area: "staff-admin" },
  "doctor/staff/attendance/report": { kind: "area", area: "staff-admin" },
  "doctor/test-bookings/[id]/report": { kind: "area", area: "test-bookings" },
  "doctor/test-bookings/patient-details": { kind: "area", area: "test-bookings" },
  "doctor/test-bookings/suggestions": { kind: "area", area: "test-bookings" },
  "doctors/[id]/photo": { kind: "area", area: "profile" },
  "health": { kind: "public", justification: "Kubernetes/liveness probe; serves no tenant data." },
  "integrations/health": { kind: "area", area: "profile" },
  "mobile/device-tokens": { kind: "area", area: "profile" },
  "mobile/devices/register": { kind: "area", area: "profile" },
  "mobile/doctor/appointments": { kind: "area", area: "appointments" },
  "mobile/doctor/appointments/[id]/consent": { kind: "area", area: "appointments" },
  "mobile/doctor/appointments/[id]/status": { kind: "area", area: "appointments" },
  "mobile/ai/tts": { kind: "area", area: "schedule" },
  "mobile/doctor/billing": { kind: "area", area: "billing" },
  "mobile/doctor/certificates": { kind: "area", area: "certificates" },
  "mobile/doctor/chat/patient/[patientId]": { kind: "area", area: "chat" },
  "mobile/doctor/clinics": { kind: "area", area: "schedule" },
  "mobile/doctor/consultations": { kind: "area", area: "consultations" },
  "mobile/doctor/earnings": { kind: "area", area: "ledger" },
  "mobile/doctor/emergency/history": { kind: "area", area: "sos" },
  "mobile/doctor/follow-ups": { kind: "area", area: "follow-ups" },
  "mobile/doctor/home": { kind: "area", area: "appointments" },
  "mobile/doctor/home-visits": { kind: "area", area: "home-visits" },
  "mobile/doctor/income-expense": { kind: "area", area: "ledger" },
  "mobile/doctor/notifications": { kind: "area", area: "notifications" },
  "mobile/doctor/patients": { kind: "area", area: "patients" },
  "mobile/doctor/patients/[id]": { kind: "area", area: "patients" },
  "mobile/doctor/prescriptions/refills": { kind: "area", area: "refills" },
  "mobile/doctor/prescriptions/refills/[id]/action": { kind: "area", area: "refills" },
  "mobile/doctor/profile": { kind: "area", area: "profile" },
  "mobile/doctor/queue/call-next": { kind: "area", area: "schedule" },
  "mobile/doctor/reviews": { kind: "area", area: "profile" },
  "mobile/doctor/schedule": { kind: "area", area: "schedule" },
  "mobile/doctor/sos/[id]/accept": { kind: "area", area: "sos" },
  "mobile/doctor/sos/[id]/arrived": { kind: "area", area: "sos" },
  "mobile/doctor/sos/[id]/call": { kind: "area", area: "sos" },
  "mobile/doctor/sos/[id]/complete": { kind: "area", area: "sos" },
  "mobile/doctor/sos/[id]/decline": { kind: "area", area: "sos" },
  "mobile/doctor/sos/[id]/emr": { kind: "area", area: "sos" },
  "mobile/doctor/sos/[id]/status": { kind: "area", area: "sos" },
  "mobile/doctor/sos/[id]/verify-otp": { kind: "area", area: "sos" },
  "mobile/doctor/sos/feed": { kind: "area", area: "sos" },
  "mobile/doctor/sos/location": { kind: "area", area: "sos" },
  "mobile/doctor/test-bookings": { kind: "area", area: "test-bookings" },
  "mobile/emergency/availability": { kind: "area", area: "sos" },
  "mobile/me/permissions": { kind: "area", area: "profile" },
  "mobile/patient/appointments": { kind: "area", area: "appointments" },
  "mobile/patient/appointments/[id]/cancel": { kind: "area", area: "appointments" },
  "mobile/patient/articles": { kind: "public", justification: "Editorial CMS articles — the same public content the marketing site renders; no tenant data." },
  "mobile/patient/articles/[slug]": { kind: "public", justification: "Editorial CMS article body by slug — public marketing content; no tenant data." },
  "mobile/patient/available-slots": { kind: "area", area: "schedule" },
  "mobile/patient/bills": { kind: "area", area: "billing" },
  "mobile/patient/bills/[id]/checkout": { kind: "area", area: "billing" },
  "mobile/patient/bills/[id]/verify": { kind: "area", area: "billing" },
  "mobile/patient/chat/[doctorId]": { kind: "area", area: "chat" },
  "mobile/patient/clinics": { kind: "area", area: "schedule" },
  "mobile/patient/doctors": { kind: "area", area: "profile" },
  "mobile/patient/documents": { kind: "area", area: "documents" },
  "mobile/patient/documents/[id]/file": { kind: "area", area: "documents" },
  "mobile/patient/emergency-contacts": { kind: "area", area: "profile" },
  "mobile/patient/emergency/history": { kind: "area", area: "sos" },
  "mobile/patient/family-members": { kind: "area", area: "profile" },
  "mobile/patient/follow-ups": { kind: "area", area: "follow-ups" },
  "mobile/patient/home": { kind: "area", area: "appointments" },
  "mobile/patient/insurance": { kind: "area", area: "profile" },
  "mobile/patient/lab-tests": { kind: "area", area: "test-bookings" },
  "mobile/patient/lab-tests/book": { kind: "area", area: "test-bookings" },
  "mobile/patient/medical-profile": { kind: "area", area: "profile" },
  "mobile/patient/notifications": { kind: "area", area: "notifications" },
  // Caregiver grant management: patient self-service over their OWN grants
  // (the floor is patients/read; the route additionally requires the patient
  // role). Subsequent data reads ride the grant edge in the object layer.
  "mobile/patient/caregivers": { kind: "area", area: "patients" },
  // Cross-clinic share lifecycle: doctor requests (patients/read), the
  // patient decides/revokes (own grant rows), the receiving doctor reads
  // through the share edge (specs/tenant-isolation).
  "mobile/record-shares": { kind: "area", area: "patients" },
  "mobile/patient/prescriptions": { kind: "area", area: "prescriptions" },
  "mobile/patient/prescriptions/refills": { kind: "area", area: "refills" },
  "mobile/patient/queue/[id]": { kind: "area", area: "schedule" },
  "mobile/patient/records": { kind: "area", area: "documents" },
  "mobile/patient/sos/[id]/call": { kind: "area", area: "sos" },
  "mobile/patient/sos/[id]/cancel": { kind: "area", area: "sos" },
  "mobile/patient/sos/pricing": { kind: "area", area: "sos" },
  "mobile/patient/sos/status/[id]": { kind: "area", area: "sos" },
  "mobile/patient/sos/trigger": { kind: "area", area: "sos" },
  "mobile/patient/test-reports": { kind: "area", area: "test-bookings" },
  "mobile/patient/test-reports/[id]/biomarkers": { kind: "area", area: "test-bookings" },
  "mobile/patient/vaccinations": { kind: "area", area: "profile" },
  "mobile/session": { kind: "area", area: "profile" },
  "mobile/session/reauth": { kind: "area", area: "profile" },
  "mobile/session/sessions": { kind: "area", area: "profile" },
  "mobile/session/sessions/[jti]": { kind: "area", area: "profile" },
  "mobile/support/tickets": { kind: "area", area: "support" },
  "mobile/support/tickets/[id]/messages": { kind: "area", area: "support" },
  "packages/order": { kind: "area", area: "shop" },
  "packages/verify": { kind: "area", area: "shop" },
  "packages/webhook": { kind: "public", justification: "Razorpay payment webhook; authenticated by the provider's HMAC signature, not a session." },
  "patient/available-slots": { kind: "area", area: "schedule" },
  "patient/sos/status/[id]": { kind: "area", area: "sos" },
  "patient/sos/stream": { kind: "area", area: "sos" },
  "patient/test-reports/[id]": { kind: "area", area: "test-bookings" },
  "patient/test-reports/[id]/summarize": { kind: "area", area: "test-bookings" },
  "prescriptions/[consultationId]": { kind: "area", area: "prescriptions" },
  "public/certificates/[code]": { kind: "public", justification: "Public certificate verification keyed by the unguessable verification code; read-only issuance record." },
  "public/file/[...path]": { kind: "public", justification: "CMS marketing assets only: allowlisted landing/blogs dirs, UUID filenames, immutable cache; all other storage stays behind auth." },
  "route/v1/directions": { kind: "area", area: "profile" },
  "shule/doctors": { kind: "integration", justification: "Partner integration staff-directory feed; API-token + integration scope." },
  "super-admin/support/export": { kind: "area", area: "support" },
  "v1/[entity]": { kind: "crud" },
  "v1/[entity]/[id]": { kind: "crud" },
  "v1/[entity]/changes": { kind: "crud" },
  "v1/events": { kind: "crud" },
};
