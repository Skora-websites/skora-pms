import "server-only";

import { inArray, sql, type SQL } from "drizzle-orm";

import { ENTITY_NAMES, type CrudOp } from "@skoracare/api-contracts";
import * as schema from "@/lib/db/schema";
import { listDoctorIdsFor } from "@/lib/queries/clinic";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import type { CurrentUser } from "@/lib/auth/user";
import { matrixGrant, type CapabilityArea, type AuthzRole } from "@/lib/authz/matrix";

/**
 * The CRUD registry — the ONLY way a table becomes reachable through
 * `/api/v1/**`. Deny-by-default: a table without an entry here 404s for every
 * role and every operation. The generic route handlers never see a raw table
 * name; they look it up here and the registry decides what is allowed.
 *
 * Why a registry: with ~85 tables, hand-written controllers don't scale and
 * copy-pasted guards drift. Each entry declares (1) the Drizzle table, (2) the
 * roles allowed per operation, (3) an optional row-scope hook that narrows
 * every query — list AND get AND update AND delete — to rows the caller may
 * touch. Zod insert/update schemas are auto-derived from the Drizzle table by
 * `drizzle-zod`, so validation always matches the real columns.
 */

// ── Role tiers (mirror lib/auth/*) ────────────────────────────────────────
const STAFF = ["admin", "manager", "doctor", "receptionist", "super_admin"];
const OWNERS = ["admin", "manager", "super_admin"];
const SUPER = ["super_admin"];

function crud(roles: string[]) {
  return { list: roles, get: roles, create: roles, update: roles, delete: roles };
}
function readOnly(roles: string[]) {
  return { list: roles, get: roles };
}
// ── Row scoping ───────────────────────────────────────────────────────────
export type CrudCtx = {
  user: CurrentUser;
  /** Practice doctor-ids the caller may see (empty = unrestricted, e.g. owner/super). */
  doctorIds: number[];
};

/**
 * Narrow queries to rows whose `doctorId` column is inside the caller's
 * practice scope. Staff callers get their resolved scope; owners/super admins
 * are unrestricted. This is the same scope resolution the doctor pages use
 * (`resolvePracticeDoctorId` + `listDoctorIdsFor`) — never a client-supplied
 * clinic/doctor id.
 */
function scopedToPractice(column: "doctorId") {
  return async (ctx: CrudCtx): Promise<SQL[]> => {
    if (ctx.doctorIds.length === 0) return [];
    // The only sql.raw in the codebase: the argument is a compile-time union
    // (audit run-1 hardening) so an arbitrary string can never reach the
    // interpolated identifier — a new scoped column must widen this union
    // deliberately, at which point prefer passing the Drizzle column object.
    return [inArray(sql.raw(`\`${snake(column)}\``), ctx.doctorIds)];
  };
}

/** Very small camelCase → snake_case for raw SQL fragments in scope hooks. */
function snake(name: string): string {
  return name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

// ── Entity configuration ──────────────────────────────────────────────────
export type EntityConfig = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  table: any; // Drizzle mysql table; typed use is via generic engine helpers
  ops: Partial<Record<CrudOp, string[]>>;
  /** Columns (JS keys) the free-text `q` parameter searches. */
  searchColumns?: string[];
  /** Columns (JS keys) `sort` and exact-match filters may target. */
  filterColumns?: string[];
  defaultSort?: string;
  /** Row-level scope applied to every query for this entity. */
  scope?: (ctx: CrudCtx) => Promise<SQL[]>;
  /**
   * The capability area this entity belongs to (specs/authz-core). The
   * engine intersects the registry's role list with the matrix's authority
   * for this area — a registry entry can never confer authority the matrix
   * denies, and the audit test proves the subset relation.
   */
  area: CapabilityArea;
  /** Columns never included in any response (e.g. password hashes). */
  hidden?: string[];
  /**
   * Columns the shared API refuses to write (422): identity fields whose
   * lifecycle belongs to dedicated flows (password hashing, role grants).
   */
  immutable?: string[];
  /** Per-field zod overrides forwarded to drizzle-zod (rare). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  overrides?: Record<string, any>;
};

const doctorScoped = (column: "doctorId" = "doctorId") => ({ scope: scopedToPractice(column) });

/**
 * The registry itself. Grouped by domain so review is easy; the roles chosen
 * mirror what the existing page/API guards enforce for the same data.
 */
export const REGISTRY: Record<string, EntityConfig> = {
  // ── Identity & settings ────────────────────────────────────────────────
  // users: create/delete stay OFF — user creation runs through the OTP
  // registration flow (hashing, OTP, audit) and must never be bypassed by a
  // generic insert.
  users: {
    area: "staff-admin",
    table: schema.users,
    ops: { list: STAFF, get: STAFF, update: OWNERS },
    searchColumns: ["name", "email", "mobileNumber"],
    // The password hash never leaves the server, and neither it nor the role
    // enum is writable here: password hashing belongs to the auth flows and
    // role changes to the RBAC panels — otherwise PUT would be a privilege
    // escalation primitive (owner -> super_admin) and an account-takeover
    // primitive (overwrite a known hash). referenceRoleId is the patient
    // OWNERSHIP anchor (action-scope's anchor rule): rewriting it would move
    // a patient across practices — an account-management flow, never a
    // generic PUT.
    hidden: ["password"],
    immutable: ["password", "role", "referenceRoleId"],
  },
  notifications: { table: schema.notifications, ops: readOnly(STAFF), searchColumns: ["title"], area: "notifications" },
  companySettings: { table: schema.companySettings, ops: { list: OWNERS, get: OWNERS, update: OWNERS }, area: "business-settings" },

  // ── Clinical core (practice-scoped) ───────────────────────────────────
  // CREATION of the invariant-heavy clinical entities stays OFF the generic
  // surface: booking enforces slot-conflict + duplicate checks, consent
  // links, notifications and revalidation (app/doctor/appointments/actions.ts);
  // consultations/billing/refills/follow-ups likewise have dedicated flows.
  // Reads and updates are shared; lifecycle writes go through those flows.
  appointments: {
    area: "appointments",
    table: schema.appointments,
    ops: { list: STAFF, get: STAFF, update: STAFF },
    searchColumns: ["patientString", "mobileNumber", "remarks"],
    filterColumns: ["doctorId", "patientId", "date", "caseType", "status"],
    defaultSort: "date",
    ...doctorScoped(),
  },
  consultations: {
    area: "consultations",
    table: schema.consultations,
    // Consultation EDITS are doctor work (specs/authz-core — the
    // encounter record is clinical content); every other tier reads.
    ops: { list: STAFF, get: STAFF, update: ["doctor", "super_admin"] },
    searchColumns: ["notes"],
    filterColumns: ["doctorId", "patientId", "appointmentId"],
    ...doctorScoped(),
  },
  followUpReminders: {
    area: "follow-ups",
    table: schema.followUpReminders,
    ops: { list: STAFF, get: STAFF, update: STAFF, delete: STAFF },
    filterColumns: ["doctorId", "patientId", "status"],
    ...doctorScoped(),
  },
  prescriptionRefillRequests: {
    area: "refills",
    table: schema.prescriptionRefillRequests,
    // Refill approval is the prescribing doctor's action (mobile
    // refills/[id]/action); the generic surface never moves refill state.
    ops: { list: STAFF, get: STAFF, update: ["doctor", "super_admin"] },
    filterColumns: ["doctorId", "patientId", "status"],
    ...doctorScoped(),
  },
  // Consultation child rows (specs/domain-services — sensitive writes owned
  // by domain services): the generic surface is READ-ONLY. The write-usage
  // inventory (doc/audit/CRUD_WRITE_INVENTORY.md) found ZERO generic-write
  // callers in either repo — symptoms/examinations/diagnoses/lab tests/
  // medications/prescription uploads are created through the consultation
  // flow, which enforces consultation linkage. A generic write here would
  // bypass that linkage invariant.
  consultationSymptoms: { table: schema.consultationSymptoms, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"], area: "consultations" },
  consultationExaminations: { table: schema.consultationExaminations, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"], area: "consultations" },
  consultationDiagnoses: { table: schema.consultationDiagnoses, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"], area: "consultations" },
  consultationLabTests: { table: schema.consultationLabTests, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"], area: "consultations" },
  consultationMedications: { table: schema.consultationMedications, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"], area: "consultations" },
  consultationPrescriptionUploads: { table: schema.consultationPrescriptionUploads, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"], area: "consultations" },
  appointmentConsultConsents: { table: schema.appointmentConsultConsents, ops: readOnly(STAFF), filterColumns: ["appointmentId"], area: "consultations" },
  doctorConsultPdfs: { table: schema.doctorConsultPdfs, ops: readOnly(STAFF), filterColumns: ["doctorId"], ...doctorScoped(), area: "consultations" },

  // ── Patients (staff-managed; patient-role surfaces stay on /api/mobile) ─
  // Vitals, patient messages and medical certificates are READ-ONLY on the
  // generic surface (zero generic-write callers per the inventory): vitals
  // and messages have dedicated flows, and certificates are issued only by
  // the certificates domain service (lib/domains/certificates) — a generic
  // write would mint an unverifiable clinical document.
  patientVitals: { table: schema.patientVitals, ops: { list: STAFF, get: STAFF }, filterColumns: ["patientId"], area: "consultations" },
  patientFamilyMembers: { table: schema.patientFamilyMembers, ops: { list: STAFF, get: STAFF, create: STAFF, update: STAFF }, filterColumns: ["patientId"], area: "patients" },
  patientInsurancePolicies: { table: schema.patientInsurancePolicies, ops: { list: STAFF, get: STAFF, create: STAFF, update: STAFF }, filterColumns: ["patientId"], area: "patients" },
  patientInsuranceClaims: { table: schema.patientInsuranceClaims, ops: { list: STAFF, get: STAFF, create: STAFF, update: STAFF }, filterColumns: ["patientId"], area: "patients" },
  patientMessages: { table: schema.patientMessages, ops: { list: STAFF, get: STAFF }, filterColumns: ["patientId"], area: "chat" },
  medicalCertificates: { table: schema.medicalCertificates, ops: { list: STAFF, get: STAFF }, filterColumns: ["patientId"], area: "certificates" },

  // ── Lab & pharmacy masters ─────────────────────────────────────────────
  labTests: { table: schema.labTests, ops: crud(STAFF), searchColumns: ["name"], area: "masters" },
  medicines: { table: schema.medicines, ops: crud(STAFF), searchColumns: ["name"], filterColumns: ["category"], area: "masters" },
  tests: { table: schema.tests, ops: crud(STAFF), searchColumns: ["name"], area: "masters" },
  symptoms: { table: schema.symptoms, ops: crud(STAFF), searchColumns: ["name"], area: "masters" },
  examinations: { table: schema.examinations, ops: crud(STAFF), searchColumns: ["name"], area: "masters" },
  diagnoses: { table: schema.diagnoses, ops: crud(STAFF), searchColumns: ["name"], area: "masters" },

  // ── Scheduling & clinic structure ──────────────────────────────────────
  doctorClinics: { table: schema.doctorClinics, ops: crud(STAFF), filterColumns: ["doctorId"], area: "schedule" },
  doctorSchedules: { table: schema.doctorSchedules, ops: crud(STAFF), filterColumns: ["doctorId"], area: "schedule" },
  clinicDoctors: { table: schema.clinicDoctors, ops: crud(STAFF), filterColumns: ["clinicId", "doctorId"], area: "schedule" },
  clinicManagers: { table: schema.clinicManagers, ops: crud(OWNERS), filterColumns: ["clinicId"], area: "staff-admin" },
  receptionistClinics: { table: schema.receptionistClinics, ops: crud(OWNERS), filterColumns: ["clinicId"], area: "staff-admin" },
  businessClinics: { table: schema.businessClinics, ops: crud(OWNERS), filterColumns: ["businessId"], area: "staff-admin" },
  staffAttendances: { table: schema.staffAttendances, ops: crud(OWNERS), filterColumns: ["userId"], area: "staff-admin" },

  // ── Billing & finance (owners; ledger rows are money — no client delete) ─
  billings: {
    area: "billing",
    table: schema.billings,
    ops: { list: STAFF, get: STAFF, update: STAFF },
    searchColumns: ["invoiceNumber"],
    filterColumns: ["doctorId", "patientId", "status"],
    ...doctorScoped(),
  },
  // Line items, ledger rows and income transactions are MONEY (specs/
  // domain-services): totals/GST/ledger post together inside the billing
  // domain service — a generic write would desync the ledger. Zero generic-
  // write callers per the inventory; the surface is read-only.
  billingLineItems: { table: schema.billingLineItems, ops: { list: STAFF, get: STAFF }, filterColumns: ["billingId"], area: "billing" },
  ledgerTransactions: { table: schema.ledgerTransactions, ops: { list: OWNERS, get: OWNERS }, filterColumns: ["doctorId"], area: "ledger" },
  transactions: { table: schema.transactions, ops: { list: OWNERS, get: OWNERS }, filterColumns: ["doctorId"], area: "ledger" },
  incomeTypes: { table: schema.incomeTypes, ops: crud(OWNERS), searchColumns: ["name"], area: "ledger" },
  expenseTypes: { table: schema.expenseTypes, ops: crud(OWNERS), searchColumns: ["name"], area: "ledger" },
  billingTypes: { table: schema.billingTypes, ops: crud(OWNERS), searchColumns: ["name"], area: "billing" },
  packagePayments: { table: schema.packagePayments, ops: readOnly(OWNERS), filterColumns: ["doctorId"], area: "billing" },
  vendors: { table: schema.vendors, ops: crud(OWNERS), searchColumns: ["name"], area: "masters" },

  // ── Marketing content & CRM ────────────────────────────────────────────
  categories: { table: schema.categories, ops: crud(STAFF), searchColumns: ["name"], area: "masters" },
  blogs: { table: schema.blogs, ops: crud(STAFF), searchColumns: ["title"], area: "masters" },
  blogImages: { table: schema.blogImages, ops: crud(STAFF), filterColumns: ["blogId"], area: "masters" },
  landingSections: { table: schema.landingSections, ops: crud(SUPER), searchColumns: ["title"], area: "masters" },
  landingItems: { table: schema.landingItems, ops: crud(SUPER), filterColumns: ["sectionId"], area: "masters" },
  leads: { table: schema.leads, ops: crud(STAFF), searchColumns: ["name", "mobile"], filterColumns: ["status"], area: "masters" },

  // ── Support ────────────────────────────────────────────────────────────
  supportTickets: { table: schema.supportTickets, ops: { list: STAFF, get: STAFF, create: STAFF, update: STAFF }, searchColumns: ["subject"], filterColumns: ["status"], area: "support" },
  supportTicketMessages: { table: schema.supportTicketMessages, ops: { list: STAFF, get: STAFF, create: STAFF, update: STAFF }, filterColumns: ["ticketId"], area: "support" },
  supportVideos: { table: schema.supportVideos, ops: { list: OWNERS, get: OWNERS, create: OWNERS, update: OWNERS }, searchColumns: ["title"], area: "support" },

  // ── Lab test bookings (practice-scoped; join table gets plain CRUD) ─────
  // Creation runs through the patient lab-test booking flow (vendor + ledger
  // logic); the generic surface reads/updates.
  testBookings: {
    area: "test-bookings",
    table: schema.testBookings,
    ops: { list: STAFF, get: STAFF, update: STAFF },
    searchColumns: ["paymentMethod"],
    filterColumns: ["doctorId", "patientId", "vendorId"],
    defaultSort: "bookingDate",
    ...doctorScoped(),
  },
  testBookingTest: { table: schema.testBookingTest, ops: crud(STAFF), filterColumns: ["testBookingId", "testId"], area: "test-bookings" },

  // ── Chat & personalization ─────────────────────────────────────────────
  // NOTE: chat rooms/messages have their own realtime flows; the generic
  // CRUD surface is for listing/history, not message delivery.
  chatRooms: { table: schema.chatRooms, ops: readOnly(STAFF), searchColumns: ["name"], area: "chat" },
  messages: { table: schema.messages, ops: readOnly(STAFF), filterColumns: ["roomId"], area: "chat" },
  userChatSettings: { table: schema.userChatSettings, ops: crud(STAFF), filterColumns: ["userId"], area: "chat" },
  favorites: { table: schema.favorites, ops: crud(STAFF), filterColumns: ["userId"], area: "chat" },

  // ── SOS / emergency (read-only for staff; lifecycle lives in its own
  // guarded dispatch APIs — a generic INSERT here would bypass dispatch) ──
  sosRequests: { table: schema.sosRequests, ops: readOnly(STAFF), filterColumns: ["status"], area: "sos" },
  sosOffers: { table: schema.sosOffers, ops: readOnly(STAFF), filterColumns: ["requestId"], area: "sos" },
  sosCases: {
    area: "sos",
    table: schema.sosCases,
    ops: readOnly(STAFF),
    filterColumns: ["status"],
    // The identity code (digest + encrypted plaintext) never leaves the server
    // through the generic layer — the OTP is served owner-only on the mobile
    // status route, and the verify path reads the digest server-side.
    hidden: ["patientOtp", "patientOtpEncrypted"],
    immutable: ["patientOtp", "patientOtpEncrypted"],
  },
  sosSettings: { table: schema.sosSettings, ops: { list: OWNERS, get: OWNERS, update: OWNERS }, area: "sos" },

  // ── Platform tenancy (super admin only) ────────────────────────────────
  businesses: { table: schema.businesses, ops: crud(SUPER), searchColumns: ["name"], area: "staff-admin" },
  businessRegistrations: { table: schema.businessRegistrations, ops: crud(SUPER), searchColumns: ["name"], area: "staff-admin" },

  // ── Assets ─────────────────────────────────────────────────────────────
  clinicAssets: { table: schema.clinicAssets, ops: crud(STAFF), searchColumns: ["name"], area: "masters" },
  assetMaintenanceLogs: { table: schema.assetMaintenanceLogs, ops: crud(STAFF), filterColumns: ["assetId"], area: "masters" },
} as const;

// ── Derived lookups ───────────────────────────────────────────────────────

export function getEntity(name: string): EntityConfig | null {
  if (!(ENTITY_NAMES as readonly string[]).includes(name)) return null;
  const cfg = REGISTRY[name];
  return cfg ?? null;
}

export function can(cfg: EntityConfig, op: CrudOp, role: string): boolean {
  if (!(cfg.ops[op] ?? []).includes(role)) return false;
  // The matrix is the ceiling (specs/authz-enforcement-coverage — generic
  // CRUD cannot bypass the matrix): a registry role list wider than the
  // role's area authority must not resurrect a denied operation. The CRUD
  // vocabulary's `get` is the matrix's `read`.
  const matrixOp = op === "get" ? "read" : op;
  return matrixGrant(cfg.area, role as AuthzRole).ops.includes(matrixOp);
}

/** Resolve the practice doctor-id scope for a staff caller (owners → []). */
export async function resolveCrudScope(user: CurrentUser): Promise<CrudCtx> {
  if (["admin", "super_admin"].includes(user.role)) {
    return { user, doctorIds: [] };
  }
  const doctorId = resolvePracticeDoctorId(user);
  const doctorIds = await listDoctorIdsFor(user, doctorId);
  return { user, doctorIds };
}
