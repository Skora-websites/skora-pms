import "server-only";

import { inArray, sql, type SQL } from "drizzle-orm";

import { ENTITY_NAMES, type CrudOp } from "@skoracare/api-contracts";
import * as schema from "@/lib/db/schema";
import { listDoctorIdsFor } from "@/lib/queries/clinic";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import type { CurrentUser } from "@/lib/auth/user";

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
    table: schema.users,
    ops: { list: STAFF, get: STAFF, update: OWNERS },
    searchColumns: ["name", "email", "mobileNumber"],
    // The password hash never leaves the server, and neither it nor the role
    // enum is writable here: password hashing belongs to the auth flows and
    // role changes to the RBAC panels — otherwise PUT would be a privilege
    // escalation primitive (owner -> super_admin) and an account-takeover
    // primitive (overwrite a known hash).
    hidden: ["password"],
    immutable: ["password", "role"],
  },
  notifications: { table: schema.notifications, ops: crud(STAFF), searchColumns: ["title"] },
  companySettings: { table: schema.companySettings, ops: { list: OWNERS, get: OWNERS, update: OWNERS } },

  // ── Clinical core (practice-scoped) ───────────────────────────────────
  // CREATION of the invariant-heavy clinical entities stays OFF the generic
  // surface: booking enforces slot-conflict + duplicate checks, consent
  // links, notifications and revalidation (app/doctor/appointments/actions.ts);
  // consultations/billing/refills/follow-ups likewise have dedicated flows.
  // Reads and updates are shared; lifecycle writes go through those flows.
  appointments: {
    table: schema.appointments,
    ops: { list: STAFF, get: STAFF, update: STAFF },
    searchColumns: ["patientString", "mobileNumber", "remarks"],
    filterColumns: ["doctorId", "patientId", "date", "caseType", "status"],
    defaultSort: "date",
    ...doctorScoped(),
  },
  consultations: {
    table: schema.consultations,
    ops: { list: STAFF, get: STAFF, update: STAFF },
    searchColumns: ["notes"],
    filterColumns: ["doctorId", "patientId", "appointmentId"],
    ...doctorScoped(),
  },
  followUpReminders: {
    table: schema.followUpReminders,
    ops: { list: STAFF, get: STAFF, update: STAFF, delete: STAFF },
    filterColumns: ["doctorId", "patientId", "status"],
    ...doctorScoped(),
  },
  prescriptionRefillRequests: {
    table: schema.prescriptionRefillRequests,
    ops: { list: STAFF, get: STAFF, update: STAFF },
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
  consultationSymptoms: { table: schema.consultationSymptoms, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"] },
  consultationExaminations: { table: schema.consultationExaminations, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"] },
  consultationDiagnoses: { table: schema.consultationDiagnoses, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"] },
  consultationLabTests: { table: schema.consultationLabTests, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"] },
  consultationMedications: { table: schema.consultationMedications, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"] },
  consultationPrescriptionUploads: { table: schema.consultationPrescriptionUploads, ops: { list: STAFF, get: STAFF }, filterColumns: ["consultationId"] },
  appointmentConsultConsents: { table: schema.appointmentConsultConsents, ops: crud(STAFF), filterColumns: ["appointmentId"] },
  doctorConsultPdfs: { table: schema.doctorConsultPdfs, ops: crud(STAFF), filterColumns: ["doctorId"], ...doctorScoped() },

  // ── Patients (staff-managed; patient-role surfaces stay on /api/mobile) ─
  // Vitals, patient messages and medical certificates are READ-ONLY on the
  // generic surface (zero generic-write callers per the inventory): vitals
  // and messages have dedicated flows, and certificates are issued only by
  // the certificates domain service (lib/domains/certificates) — a generic
  // write would mint an unverifiable clinical document.
  patientVitals: { table: schema.patientVitals, ops: { list: STAFF, get: STAFF }, filterColumns: ["patientId"] },
  patientFamilyMembers: { table: schema.patientFamilyMembers, ops: crud(STAFF), filterColumns: ["patientId"] },
  patientInsurancePolicies: { table: schema.patientInsurancePolicies, ops: crud(STAFF), filterColumns: ["patientId"] },
  patientInsuranceClaims: { table: schema.patientInsuranceClaims, ops: crud(STAFF), filterColumns: ["patientId"] },
  patientMessages: { table: schema.patientMessages, ops: { list: STAFF, get: STAFF }, filterColumns: ["patientId"] },
  medicalCertificates: { table: schema.medicalCertificates, ops: { list: STAFF, get: STAFF }, filterColumns: ["patientId"] },

  // ── Lab & pharmacy masters ─────────────────────────────────────────────
  labTests: { table: schema.labTests, ops: crud(STAFF), searchColumns: ["name"] },
  medicines: { table: schema.medicines, ops: crud(STAFF), searchColumns: ["name"], filterColumns: ["category"] },
  tests: { table: schema.tests, ops: crud(STAFF), searchColumns: ["name"] },
  symptoms: { table: schema.symptoms, ops: crud(STAFF), searchColumns: ["name"] },
  examinations: { table: schema.examinations, ops: crud(STAFF), searchColumns: ["name"] },
  diagnoses: { table: schema.diagnoses, ops: crud(STAFF), searchColumns: ["name"] },

  // ── Scheduling & clinic structure ──────────────────────────────────────
  doctorClinics: { table: schema.doctorClinics, ops: crud(STAFF), filterColumns: ["doctorId"] },
  doctorSchedules: { table: schema.doctorSchedules, ops: crud(STAFF), filterColumns: ["doctorId"] },
  clinicDoctors: { table: schema.clinicDoctors, ops: crud(STAFF), filterColumns: ["clinicId", "doctorId"] },
  clinicManagers: { table: schema.clinicManagers, ops: crud(OWNERS), filterColumns: ["clinicId"] },
  receptionistClinics: { table: schema.receptionistClinics, ops: crud(OWNERS), filterColumns: ["clinicId"] },
  businessClinics: { table: schema.businessClinics, ops: crud(OWNERS), filterColumns: ["businessId"] },
  staffAttendances: { table: schema.staffAttendances, ops: crud(OWNERS), filterColumns: ["userId"] },

  // ── Billing & finance (owners; ledger rows are money — no client delete) ─
  billings: {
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
  billingLineItems: { table: schema.billingLineItems, ops: { list: STAFF, get: STAFF }, filterColumns: ["billingId"] },
  ledgerTransactions: { table: schema.ledgerTransactions, ops: { list: OWNERS, get: OWNERS }, filterColumns: ["doctorId"] },
  transactions: { table: schema.transactions, ops: { list: OWNERS, get: OWNERS }, filterColumns: ["doctorId"] },
  incomeTypes: { table: schema.incomeTypes, ops: crud(OWNERS), searchColumns: ["name"] },
  expenseTypes: { table: schema.expenseTypes, ops: crud(OWNERS), searchColumns: ["name"] },
  billingTypes: { table: schema.billingTypes, ops: crud(OWNERS), searchColumns: ["name"] },
  packagePayments: { table: schema.packagePayments, ops: readOnly(OWNERS), filterColumns: ["doctorId"] },
  vendors: { table: schema.vendors, ops: crud(OWNERS), searchColumns: ["name"] },

  // ── Marketing content & CRM ────────────────────────────────────────────
  categories: { table: schema.categories, ops: crud(STAFF), searchColumns: ["name"] },
  blogs: { table: schema.blogs, ops: crud(STAFF), searchColumns: ["title"] },
  blogImages: { table: schema.blogImages, ops: crud(STAFF), filterColumns: ["blogId"] },
  landingSections: { table: schema.landingSections, ops: crud(SUPER), searchColumns: ["title"] },
  landingItems: { table: schema.landingItems, ops: crud(SUPER), filterColumns: ["sectionId"] },
  leads: { table: schema.leads, ops: crud(STAFF), searchColumns: ["name", "mobile"], filterColumns: ["status"] },

  // ── Support ────────────────────────────────────────────────────────────
  supportTickets: { table: schema.supportTickets, ops: crud(STAFF), searchColumns: ["subject"], filterColumns: ["status"] },
  supportTicketMessages: { table: schema.supportTicketMessages, ops: crud(STAFF), filterColumns: ["ticketId"] },
  supportVideos: { table: schema.supportVideos, ops: crud(OWNERS), searchColumns: ["title"] },

  // ── Lab test bookings (practice-scoped; join table gets plain CRUD) ─────
  // Creation runs through the patient lab-test booking flow (vendor + ledger
  // logic); the generic surface reads/updates.
  testBookings: {
    table: schema.testBookings,
    ops: { list: STAFF, get: STAFF, update: STAFF },
    searchColumns: ["paymentMethod"],
    filterColumns: ["doctorId", "patientId", "vendorId"],
    defaultSort: "bookingDate",
    ...doctorScoped(),
  },
  testBookingTest: { table: schema.testBookingTest, ops: crud(STAFF), filterColumns: ["testBookingId", "testId"] },

  // ── Chat & personalization ─────────────────────────────────────────────
  // NOTE: chat rooms/messages have their own realtime flows; the generic
  // CRUD surface is for listing/history, not message delivery.
  chatRooms: { table: schema.chatRooms, ops: readOnly(STAFF), searchColumns: ["name"] },
  messages: { table: schema.messages, ops: readOnly(STAFF), filterColumns: ["roomId"] },
  userChatSettings: { table: schema.userChatSettings, ops: crud(STAFF), filterColumns: ["userId"] },
  favorites: { table: schema.favorites, ops: crud(STAFF), filterColumns: ["userId"] },

  // ── SOS / emergency (read-only for staff; lifecycle lives in its own
  // guarded dispatch APIs — a generic INSERT here would bypass dispatch) ──
  sosRequests: { table: schema.sosRequests, ops: readOnly(STAFF), filterColumns: ["status"] },
  sosOffers: { table: schema.sosOffers, ops: readOnly(STAFF), filterColumns: ["requestId"] },
  sosCases: {
    table: schema.sosCases,
    ops: readOnly(STAFF),
    filterColumns: ["status"],
    // The identity code (digest + encrypted plaintext) never leaves the server
    // through the generic layer — the OTP is served owner-only on the mobile
    // status route, and the verify path reads the digest server-side.
    hidden: ["patientOtp", "patientOtpEncrypted"],
    immutable: ["patientOtp", "patientOtpEncrypted"],
  },
  sosSettings: { table: schema.sosSettings, ops: { list: OWNERS, get: OWNERS, update: OWNERS } },

  // ── Platform tenancy (super admin only) ────────────────────────────────
  businesses: { table: schema.businesses, ops: crud(SUPER), searchColumns: ["name"] },
  businessRegistrations: { table: schema.businessRegistrations, ops: crud(SUPER), searchColumns: ["name"] },

  // ── Assets ─────────────────────────────────────────────────────────────
  clinicAssets: { table: schema.clinicAssets, ops: crud(STAFF), searchColumns: ["name"] },
  assetMaintenanceLogs: { table: schema.assetMaintenanceLogs, ops: crud(STAFF), filterColumns: ["assetId"] },
} as const;

// ── Derived lookups ───────────────────────────────────────────────────────

export function getEntity(name: string): EntityConfig | null {
  if (!(ENTITY_NAMES as readonly string[]).includes(name)) return null;
  const cfg = REGISTRY[name];
  return cfg ?? null;
}

export function can(cfg: EntityConfig, op: CrudOp, role: string): boolean {
  return (cfg.ops[op] ?? []).includes(role);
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
