/**
 * The authorization permission matrix (specs/authz-core; design D2).
 *
 * ONE code-reviewed source of truth for "who may do what" across all six
 * roles. The matrix mirrors TODAY'S effective behavior (the guards it wraps:
 * requireRole, requireApiPermission, requireDoctorPermission, action-scope,
 * getBusinessScope, the CRUD registry) so it can land dark and then carry
 * the enforcement it generates.
 *
 * Two layers compose into an effective decision:
 *   1. MATRIX[area][role]  — the role's structural authority (ops + gates)
 *   2. spatie grants       — per-user module permissions for module-gated
 *                            roles (doctor/receptionist/manager); admin-tier
 *                            owners bypass module gates, exactly as
 *                            requireAdminTier does today.
 *
 * Effective permission = role authority ∧ (module gate satisfied). A role
 * with no matrix entry for an area has NO authority there — deny by default.
 *
 * Special structural rules (sensitive-operations spec) are marked on the
 * grant: `clinical: true` areas refuse receptionist writes REGARDLESS of
 * module grants; `financial: true` areas require the financial permission;
 * `selfOnly: true` areas are usable by the caller only on their own objects.
 */

/** The six roles (lib/auth/user.ts + super_admin). */
export type AuthzRole = "patient" | "doctor" | "receptionist" | "manager" | "admin" | "super_admin";

export const AUTHZ_ROLES: readonly AuthzRole[] = [
  "patient",
  "doctor",
  "receptionist",
  "manager",
  "admin",
  "super_admin",
];

/** The generic operations the matrix governs. */
export type AuthzOperation = "list" | "read" | "create" | "update" | "delete";

export const AUTHZ_OPERATIONS: readonly AuthzOperation[] = [
  "list",
  "read",
  "create",
  "update",
  "delete",
];

/** Capability areas — durable system boundaries, not route prefixes. */
export type CapabilityArea =
  | "patients"
  | "appointments"
  | "schedule"
  | "follow-ups"
  | "home-visits"
  | "test-bookings"
  | "consultations"
  | "prescriptions"
  | "clinical-notes"
  | "certificates"
  | "billing"
  | "ledger"
  | "documents"
  | "sos"
  | "chat"
  | "notifications"
  | "support"
  | "shop"
  | "staff-admin"
  | "business-settings"
  | "profile"
  | "content"
  | "masters"
  | "refills";

/** A role's structural authority over one area. */
export type AreaGrant = {
  /** Operations the role may attempt (object scope still applies). */
  ops: readonly AuthzOperation[];
  /** The spatie MODULE name whose per-user grant gates this role's access
   * (undefined = no module gate for this role — role-level authority). */
  module?: string;
  /** Clinical content: receptionist WRITES are structurally refused even
   * with a module grant (specs/sensitive-operations). */
  clinical?: boolean;
  /** Financial content: requires the area's financial permission chain. */
  financial?: boolean;
  /** The caller may operate ONLY on objects they own (patients on their own
   * records; the object layer enforces the owning party). */
  selfOnly?: boolean;
  /** Admin-tier owners bypass the module gate (requireAdminTier parity);
   * managers must hold it. */
  ownerBypass?: boolean;
};

/** Structural authority: everything a role can do WITHOUT a module grant. */
const BASE: Partial<Record<AuthzRole, Partial<Record<CapabilityArea, AreaGrant>>>> = {
  patient: {
    appointments: { ops: ["list", "read", "create", "update", "delete"], selfOnly: true },
    notifications: { ops: ["list", "read"], selfOnly: true },
    support: { ops: ["list", "read", "create"], selfOnly: true },
    sos: { ops: ["list", "read", "create"], selfOnly: true },
    chat: { ops: ["list", "read", "create"], selfOnly: true },
  },
  super_admin: {
    // Platform role: module gates do not apply; object scope resolves per flow.
    patients: { ops: AUTHZ_OPERATIONS },
    appointments: { ops: AUTHZ_OPERATIONS },
    schedule: { ops: AUTHZ_OPERATIONS },
    "follow-ups": { ops: AUTHZ_OPERATIONS },
    "home-visits": { ops: AUTHZ_OPERATIONS },
    "test-bookings": { ops: AUTHZ_OPERATIONS },
    consultations: { ops: AUTHZ_OPERATIONS },
    prescriptions: { ops: AUTHZ_OPERATIONS },
    "clinical-notes": { ops: AUTHZ_OPERATIONS },
    certificates: { ops: AUTHZ_OPERATIONS },
    billing: { ops: AUTHZ_OPERATIONS, financial: true },
    ledger: { ops: AUTHZ_OPERATIONS, financial: true },
    documents: { ops: AUTHZ_OPERATIONS },
    sos: { ops: AUTHZ_OPERATIONS },
    chat: { ops: AUTHZ_OPERATIONS },
    masters: { ops: AUTHZ_OPERATIONS },
    notifications: { ops: ["list", "read"] },
    support: { ops: AUTHZ_OPERATIONS },
    shop: { ops: AUTHZ_OPERATIONS },
    "staff-admin": { ops: AUTHZ_OPERATIONS },
    "business-settings": { ops: AUTHZ_OPERATIONS },
  },
};

/** Module-gated staff areas — the spatie module name IS the gate. */
function gated(
  ops: readonly AuthzOperation[],
  module: string,
  extra: Partial<AreaGrant> = {}
): AreaGrant {
  return { ops, module, ownerBypass: true, ...extra };
}

/**
 * MODULE_GATED: areas whose staff access rides the spatie module grants
 * (doctor/receptionist/manager hold module permissions; admin owners bypass
 * — requireAdminTier parity). Each area names its spatie module.
 */
const MODULE_GATED: Record<string, { module: string; ops: readonly AuthzOperation[]; extra?: Partial<AreaGrant> }> = {
  patients: { module: "registrations", ops: ["list", "read", "create", "update"] },
  appointments: { module: "appointments", ops: AUTHZ_OPERATIONS },
  schedule: { module: "schedule", ops: AUTHZ_OPERATIONS },
  "follow-ups": { module: "follow-up", ops: AUTHZ_OPERATIONS },
  "home-visits": { module: "home-visit", ops: AUTHZ_OPERATIONS },
  "test-bookings": { module: "test-booking", ops: AUTHZ_OPERATIONS },
  consultations: { module: "consultations", ops: AUTHZ_OPERATIONS, extra: { clinical: true } },
  billing: { module: "billing", ops: AUTHZ_OPERATIONS, extra: { financial: true } },
  ledger: { module: "income-expense", ops: AUTHZ_OPERATIONS, extra: { financial: true } },
  chat: { module: "chat", ops: AUTHZ_OPERATIONS },
  shop: { module: "shop", ops: AUTHZ_OPERATIONS },
  support: { module: "support", ops: ["list", "read", "create", "update"] },
};

/**
 * CLINICAL_STRUCTURAL: areas whose WRITES are clinical content — refused for
 * receptionists (and every non-doctor tier below admin) structurally, per
 * specs/sensitive-operations, regardless of module grants. Doctors hold them
 * by role (the clinical core), not by module grant.
 */
const CLINICAL_STRUCTURAL: Partial<Record<CapabilityArea, AreaGrant>> = {
  prescriptions: {
    ops: AUTHZ_OPERATIONS,
    clinical: true,
  },
  "clinical-notes": {
    ops: AUTHZ_OPERATIONS,
    clinical: true,
  },
  certificates: {
    ops: AUTHZ_OPERATIONS,
    clinical: true,
  },
};

/**
 * THE MATRIX. Read it as: MATRIX[area][role] = the role's authority there.
 * A missing cell = deny (specs/authz-core — deny by default).
 */
export const MATRIX: Record<CapabilityArea, Partial<Record<AuthzRole, AreaGrant>>> = {
  patients: {
    patient: { ops: ["list", "read"], selfOnly: true },
    ...gatedStaff("patients"),
  },
  appointments: {
    patient: { ops: ["list", "read", "create", "update", "delete"], selfOnly: true },
    ...gatedStaff("appointments"),
  },
  schedule: {
    // Slot availability is booking-prerequisite data, not a patient-owned
    // record — the patient reads it unscoped (no selfOnly), writes nothing.
    patient: { ops: ["read"] },
    ...gatedStaff("schedule"),
  },
  "follow-ups": {
    patient: { ops: ["list", "read"], selfOnly: true },
    ...gatedStaff("follow-ups"),
  },
  "home-visits": gatedStaff("home-visits"),
  "test-bookings": {
    patient: { ops: ["list", "read", "create"], selfOnly: true },
    ...gatedStaff("test-bookings"),
  },
  // Consultations (the encounter record carrying prescriptions/notes):
  // writes are doctor-granted; manager/admin read-only — saveConsultation
  // refuses every non-doctor today.
  consultations: {
    ...gatedStaff("consultations", ["list", "read"]),
  },
  prescriptions: {
    doctor: CLINICAL_STRUCTURAL.prescriptions!,
    // The patient reads their OWN prescriptions (selfOnly — the object
    // layer binds the read to the owning patient). Refill REQUESTS are
    // their own area (`refills`) — prescription CONTENT writes stay
    // doctor-structural.
    patient: { ops: ["list", "read"], selfOnly: true },
    // Front-desk and oversight READS mirror the generic surface's readOnly
    // staff access; writes stay doctor-structural.
    receptionist: { ops: ["list", "read"] },
    manager: { ops: ["list", "read"] },
    admin: { ops: ["list", "read"] },
  },
  "clinical-notes": {
    doctor: CLINICAL_STRUCTURAL["clinical-notes"]!,
    receptionist: { ops: ["list", "read"] },
    manager: { ops: ["list", "read"] },
    admin: { ops: ["list", "read"] },
  },
  certificates: {
    doctor: CLINICAL_STRUCTURAL.certificates!,
    receptionist: { ops: ["list", "read"] },
    manager: { ops: ["list", "read"] },
    admin: { ops: ["list", "read"] },
  },
  billing: {
    ...gatedStaff("billing"),
  },
  ledger: {
    ...gatedStaff("ledger"),
  },
  documents: {
    // Documents ride the owning object's area clearance + category rules
    // (specs/object-access). The patient lists/reads/downloads their own
    // external records and uploads new ones.
    patient: { ops: AUTHZ_OPERATIONS, selfOnly: true },
    doctor: { ops: ["list", "read"] },
    receptionist: { ops: ["list", "read"] },
    manager: { ops: ["list", "read"] },
    admin: { ops: ["list", "read"] },
  },
  sos: {
    patient: { ops: ["list", "read", "create", "update"], selfOnly: true },
    // Lifecycle WRITES (accept/arrive/complete/decline) are enforced by the
    // sensitive-operations layer (on-duty doctor + device trust) — never by
    // matrix authority alone. The staff cells exist for the practice's SOS
    // configuration ownership (sosSettings) and the generic surface's
    // read-only staff views; the registry intersection keeps lifecycle rows
    // read-only there.
    doctor: { ops: AUTHZ_OPERATIONS },
    receptionist: { ops: ["list", "read"] },
    manager: { ops: AUTHZ_OPERATIONS },
    admin: { ops: AUTHZ_OPERATIONS },
  },
  chat: {
    patient: { ops: ["list", "read", "create"], selfOnly: true },
    ...gatedStaff("chat"),
  },
  notifications: {
    patient: { ops: ["list", "read", "update"], selfOnly: true },
    doctor: { ops: ["list", "read"], selfOnly: true },
    receptionist: { ops: ["list", "read"], selfOnly: true },
    manager: { ops: ["list", "read"] },
    admin: { ops: ["list", "read"] },
  },
  support: {
    patient: { ops: ["list", "read", "create"], selfOnly: true },
    ...gatedStaff("support"),
  },
  shop: {
    ...gatedStaff("shop"),
  },
  "staff-admin": {
    // The admin tier (requireAdminTier parity): managers reach staff
    // administration through their module-gated pages, owners without a
    // gate — the same tier the /admin shell admits.
    //
    // The DOCTOR tier runs its own practice-level staff/role management at
    // /doctor/roles, gated by the `roles-permissions` module (the layout
    // gate + requireDoctorPermission("roles-*")) — the matrix mirrors that:
    // the module grant decides, exactly as today (sweep finding, change
    // complete-web-ui-permission-parity task 1.6).
    doctor: gated(AUTHZ_OPERATIONS, "roles-permissions"),
    receptionist: gated(AUTHZ_OPERATIONS, "roles-permissions"),
    manager: { ops: AUTHZ_OPERATIONS },
    admin: { ops: AUTHZ_OPERATIONS },
    super_admin: { ops: AUTHZ_OPERATIONS },
  },
  // Self-service surfaces (own profile, session, devices, permission answer):
  // every authenticated role operates ONLY on their own row.
  profile: {
    patient: { ops: AUTHZ_OPERATIONS, selfOnly: true },
    doctor: { ops: AUTHZ_OPERATIONS, selfOnly: true },
    receptionist: { ops: AUTHZ_OPERATIONS, selfOnly: true },
    manager: { ops: AUTHZ_OPERATIONS, selfOnly: true },
    admin: { ops: AUTHZ_OPERATIONS, selfOnly: true },
    super_admin: { ops: AUTHZ_OPERATIONS, selfOnly: true },
  },
  // Editorial content (articles): readable by patients and staff; managed
  // through the CMS tier.
  content: {
    patient: { ops: ["list", "read"] },
    doctor: { ops: ["list", "read"] },
    receptionist: { ops: ["list", "read"] },
    manager: { ops: ["list", "read"] },
    admin: { ops: AUTHZ_OPERATIONS },
    super_admin: { ops: AUTHZ_OPERATIONS },
  },
  "business-settings": {
    manager: { ops: AUTHZ_OPERATIONS },
    admin: { ops: AUTHZ_OPERATIONS },
    super_admin: { ops: AUTHZ_OPERATIONS },
  },
  // The refill lifecycle is its own domain (request → approve → fulfill):
  // the patient files requests for their OWN prescriptions; the approving
  // doctor works the queue; oversight reads.
  refills: {
    patient: { ops: ["list", "read", "create"], selfOnly: true },
    doctor: { ops: AUTHZ_OPERATIONS },
    receptionist: { ops: ["list", "read"] },
    manager: { ops: ["list", "read"] },
    admin: { ops: ["list", "read"] },
    super_admin: { ops: AUTHZ_OPERATIONS },
  },
  // Reference/master data (lab tests, medicines, symptoms, vendors, assets,
  // marketing content): internal data management for the staff tier, no
  // module gate — the generic surface's STAFF tier, mirrored.
  masters: {
    doctor: { ops: AUTHZ_OPERATIONS },
    receptionist: { ops: AUTHZ_OPERATIONS },
    manager: { ops: AUTHZ_OPERATIONS },
    admin: { ops: AUTHZ_OPERATIONS },
    super_admin: { ops: AUTHZ_OPERATIONS },
  },
};

/** Staff-tier entries for a module-gated area (doctor/receptionist/manager/admin).
 * `managerAdminOps` narrows the manager/admin cells (default: the area's ops) —
 * used where writes are doctor-granted regardless of module grants. */
function gatedStaff(
  area: keyof typeof MODULE_GATED,
  managerAdminOps?: readonly AuthzOperation[]
): Partial<Record<AuthzRole, AreaGrant>> {
  const g = MODULE_GATED[area];
  const clinical = g.extra?.clinical ?? false;
  const financial = g.extra?.financial ?? false;
  const tierOps = managerAdminOps ?? g.ops;
  return {
    doctor: gated(g.ops, g.module, { clinical, financial }),
    receptionist: gated(
      // Clinical content: receptionist WRITES are structurally impossible —
      // the sensitive-operations layer refuses them even with the module.
      clinical ? (["list", "read"] as const) : g.ops,
      g.module,
      { clinical, financial }
    ),
    manager: gated(tierOps, g.module, { clinical, financial }),
    admin: { ops: tierOps, ownerBypass: true, clinical, financial },
  };
}

/** Deny result — no authority in the matrix at all. */
export const DENY: AreaGrant = { ops: [] };

/** The matrix cell for (area, role) — missing cell = deny by default. */
export function matrixGrant(area: CapabilityArea, role: AuthzRole): AreaGrant {
  // MATRIX carries the staff/module-gated cells; BASE carries the structural
  // patient (selfOnly) and super_admin (platform) defaults. A role absent
  // from BOTH = deny by default.
  return MATRIX[area]?.[role] ?? BASE[role]?.[area] ?? DENY;
}

/** All areas the matrix knows. */
export function capabilityAreas(): readonly CapabilityArea[] {
  return Object.keys(MATRIX) as CapabilityArea[];
}

/**
 * Effective operations for (area, role, granted module permissions): role
 * authority ∩ module gate. Admin-tier owners bypass the module gate
 * (requireAdminTier parity); super_admin bypasses all gates. The clinical
 * structural rule is already baked into the matrix cells (receptionist ops
 * are read-only there), so no runtime special-casing is needed.
 */
export function effectiveOperations(
  area: CapabilityArea,
  role: AuthzRole,
  grantedModules: ReadonlySet<string>
): Set<AuthzOperation> {
  const grant = matrixGrant(area, role);
  if (grant.ops.length === 0) return new Set();
  if (role === "super_admin") return new Set(grant.ops);
  if (grant.module && role !== "admin" && !grantedModules.has(grant.module)) {
    return new Set();
  }
  return new Set(grant.ops);
}

/**
 * The permission/visibility answer the UI consumes (specs/
 * ui-permission-parity): per area, the operations the caller may attempt.
 * Generated from THIS matrix — the same one the enforcement layer reads —
 * so the answer and the enforcement cannot diverge.
 */
export function permissionAnswer(
  role: AuthzRole,
  grantedModules: ReadonlySet<string>
): Record<CapabilityArea, AuthzOperation[]> {
  const answer = {} as Record<CapabilityArea, AuthzOperation[]>;
  for (const area of capabilityAreas()) {
    answer[area] = [...effectiveOperations(area, role, grantedModules)];
  }
  return answer;
}

/** Every spatie module name the matrix references (seed-parity test target). */
export function referencedModules(): readonly string[] {
  const names = new Set<string>();
  for (const area of capabilityAreas()) {
    for (const role of AUTHZ_ROLES) {
      const grant = MATRIX[area]?.[role];
      if (grant?.module) names.add(grant.module);
    }
  }
  return [...names].sort();
}
