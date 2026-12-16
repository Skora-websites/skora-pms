import {
  mysqlTable,
  mysqlEnum,
  varchar,
  text,
  longtext,
  mediumtext,
  int,
  tinyint,
  bigint,
  decimal,
  boolean,
  json,
  date,
  datetime,
  timestamp,
  time,
  index,
  uniqueIndex,
  primaryKey,
  foreignKey,
  mysqlSchema,
} from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";

// ─────────────────────────────────────────────────────────────────────────────
// Auth / Framework tables (Laravel-compatible)
// ─────────────────────────────────────────────────────────────────────────────

export const users = mysqlTable(
  "users",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    referenceRoleId: bigint("reference_role_id", { mode: "number" }),
    doctorId: bigint("doctor_id", { mode: "number" }),
    name: varchar("name", { length: 255 }).notNull(),
    qualification: varchar("qualification", { length: 255 }),
    specialization: varchar("specialization", { length: 255 }),
    registrationNumber: varchar("registration_number", { length: 255 }),
    /** ABDM Healthcare Professional Registry id (migration 0037, ADR 002 Phase 0) — e.g. "name@hpr.abdm". */
    hprId: varchar("hpr_id", { length: 255 }),
    registrationId: varchar("registration_id", { length: 255 }),
    role: mysqlEnum("role", [
      "admin",
      "super_admin",
      "doctor",
      "patient",
      "receptionist",
      "manager",
    ])
      .default("patient")
      .notNull(),
    email: varchar("email", { length: 255 }),
    password: varchar("password", { length: 255 }).notNull(),
    phone: varchar("phone", { length: 255 }),
    profilePhotoPath: varchar("profile_photo_path", { length: 2048 }),
    signaturePath: varchar("signature_path", { length: 2048 }),
    notificationPreferences: json("notification_preferences"),
    address: varchar("address", { length: 255 }),
    gender: varchar("gender", { length: 255 }),
    referredBy: varchar("referred_by", { length: 200 }),
    /** Patient-reported allergies / adverse reactions (free text). */
    allergies: text("allergies"),
    dob: varchar("dob", { length: 50 }),
    pincode: int("pincode"),
    state: varchar("state", { length: 100 }),
    city: varchar("city", { length: 100 }),
    streetAddress: varchar("street_address", { length: 100 }),
    latitude: decimal("latitude", { precision: 10, scale: 7 }),
    longitude: decimal("longitude", { precision: 10, scale: 7 }),
    status: varchar("status", { length: 255 }).notNull().default("active"),
    /** Business Owner who also practices as a doctor (registration flag,
        migration 0041). Grants the Doctor role + clinical-core permissions and
        includes the owner in doctor dropdowns/rosters for their clinics. */
    isAlsoDoctor: boolean("is_also_doctor").default(false),
    onDuty: boolean("on_duty").default(false),
    clinicOnDuty: boolean("clinic_on_duty").default(false),
    homeVisitOnDuty: boolean("home_visit_on_duty").default(false),
    emailVerifiedAt: timestamp("email_verified_at"),
    rememberToken: varchar("remember_token", { length: 100 }),
    currentTeamId: bigint("current_team_id", { mode: "number" }),
    twoFactorSecret: text("two_factor_secret"),
    twoFactorRecoveryCodes: text("two_factor_recovery_codes"),
    twoFactorConfirmedAt: timestamp("two_factor_confirmed_at"),
    salutation: varchar("salutation", { length: 50 }),
    aadhaarNo: varchar("aadhaar_no", { length: 12 }),
    trialEndsAt: timestamp("trial_ends_at"),
    /** Purchased package id (e.g. "package-2") — NULL while on trial/legacy. */
    packageId: varchar("package_id", { length: 50 }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("users_email_unique").on(t.email),
    uniqueIndex("users_registration_id_unique").on(t.registrationId),
    index("users_reference_role_id_foreign").on(t.referenceRoleId),
    index("users_doctor_id_foreign").on(t.doctorId),
    foreignKey({
      columns: [t.referenceRoleId],
      foreignColumns: [t.id],
    }).onDelete("set null"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [t.id],
    }).onDelete("set null"),
  ]
);

export const passwordResetTokens = mysqlTable("password_reset_tokens", {
  email: varchar("email", { length: 255 }).primaryKey(),
  token: varchar("token", { length: 255 }).notNull(),
  createdAt: timestamp("created_at"),
});

export const registrationOtps = mysqlTable("registration_otps", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  email: varchar("email", { length: 255 }).notNull(),
  otp: varchar("otp", { length: 10 }).notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  used: boolean("used").default(false),
  createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`),
});

export const sessions = mysqlTable(
  "sessions",
  {
    id: varchar("id", { length: 255 }).primaryKey(),
    userId: bigint("user_id", { mode: "number" }),
    ipAddress: varchar("ip_address", { length: 45 }),
    userAgent: text("user_agent"),
    payload: longtext("payload").notNull(),
    lastActivity: int("last_activity").notNull(),
    /** Server-authoritative lifetime (specs/session-lifecycle; design D1):
     * unix seconds — the DB decides expiry, not the token's own claims. */
    issuedAt: int("issued_at"),
    absoluteExpiresAt: int("absolute_expires_at"),
    /** Device binding recorded when the session was established from a
     * registered device (design D4); null for web sessions and old builds. */
    deviceId: varchar("device_id", { length: 128 }),
    platform: varchar("platform", { length: 16 }),
  },
  (t) => [index("sessions_user_id_index").on(t.userId), index("sessions_last_activity_index").on(t.lastActivity)]
);

export const deviceRegistrations = mysqlTable(
  "device_registrations",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    /** Client-generated stable device identity, SecureStore-persisted. */
    deviceId: varchar("device_id", { length: 128 }).notNull(),
    platform: varchar("platform", { length: 16 }).notNull(),
    label: varchar("label", { length: 255 }),
    /** Server-verified attestation state (design D5) — never client-asserted. */
    attestationState: mysqlEnum("attestation_state", ["none", "play_integrity", "app_attest"])
      .notNull()
      .default("none"),
    attestationVerifiedAt: datetime("attestation_verified_at", { fsp: 3 }),
    lastSeenAt: datetime("last_seen_at", { fsp: 3 }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    uniqueIndex("device_registrations_user_device_unique").on(t.userId, t.deviceId),
    index("device_registrations_user_id_idx").on(t.userId),
  ]
);

export type DeviceRegistrationRow = typeof deviceRegistrations.$inferSelect;
export type NewDeviceRegistrationRow = typeof deviceRegistrations.$inferInsert;

/**
 * Caregiver grants (specs/tenant-isolation; design D5; migration 0062): a
 * patient (or guardian-of-record flow) grants a caregiver account scoped,
 * REVOCABLE read access to designated record categories. Write access is
 * never granted; revocation is a status update — the history stays queryable
 * (MySQL is authoritative; no Redis grant state).
 */
export const caregiverGrants = mysqlTable(
  "caregiver_grants",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    /** The caregiver account receiving the read grant. */
    guardianUserId: bigint("guardian_user_id", { mode: "number" }).notNull(),
    /** The patient whose records are shared. */
    patientUserId: bigint("patient_user_id", { mode: "number" }).notNull(),
    /** Record categories readable under the grant (design Open Question —
    * starting set: appointments, prescriptions, reports, bills). */
    categories: json("categories").notNull(),
    status: mysqlEnum("status", ["active", "revoked"]).notNull().default("active"),
    grantedByUserId: bigint("granted_by_user_id", { mode: "number" }),
    grantedAt: datetime("granted_at", { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    revokedAt: datetime("revoked_at", { fsp: 3 }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    uniqueIndex("caregiver_grants_pair_unique").on(t.guardianUserId, t.patientUserId),
    index("caregiver_grants_patient_idx").on(t.patientUserId),
    index("caregiver_grants_status_idx").on(t.status),
  ]
);

export type CaregiverGrantRow = typeof caregiverGrants.$inferSelect;
export type NewCaregiverGrantRow = typeof caregiverGrants.$inferInsert;

/**
 * Cross-clinic record share grants (specs/tenant-isolation; design D5;
 * migration 0062): a treating clinician reads a patient's designated
 * categories at ANOTHER clinic, valid only with the patient's recorded
 * consent or under the narrowly-scoped emergency exception (basis), and
 * always time-boxed. origin_clinic_id is a soft reference to
 * doctor_clinics (no FK — clinic rows rotate; a share grant must not
 * cascade away with them).
 */
export const recordShareGrants = mysqlTable(
  "record_share_grants",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    originDoctorId: bigint("origin_doctor_id", { mode: "number" }).notNull(),
    originClinicId: bigint("origin_clinic_id", { mode: "number" }),
    receivingDoctorId: bigint("receiving_doctor_id", { mode: "number" }).notNull(),
    patientUserId: bigint("patient_user_id", { mode: "number" }).notNull(),
    /** Record categories readable under the share. */
    categories: json("categories").notNull(),
    /** Reference to the patient's recorded consent (consent flow artifact). */
    consentRef: varchar("consent_ref", { length: 255 }),
    basis: mysqlEnum("basis", ["consent", "emergency"]).notNull().default("consent"),
    status: mysqlEnum("status", ["active", "expired", "revoked", "pending_consent"])
      .notNull()
      .default("active"),
    validFrom: datetime("valid_from", { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    validUntil: datetime("valid_until", { fsp: 3 }).notNull(),
    createdByUserId: bigint("created_by_user_id", { mode: "number" }),
    createdAt: datetime("created_at", { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
    updatedAt: datetime("updated_at", { fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  },
  (t) => [
    index("record_share_grants_receiving_idx").on(t.receivingDoctorId, t.patientUserId),
    index("record_share_grants_patient_idx").on(t.patientUserId),
    index("record_share_grants_status_idx").on(t.status, t.validUntil),
  ]
);

export type RecordShareGrantRow = typeof recordShareGrants.$inferSelect;
export type NewRecordShareGrantRow = typeof recordShareGrants.$inferInsert;

export const cache = mysqlTable("cache", {
  key: varchar("key", { length: 255 }).primaryKey(),
  value: mediumtext("value").notNull(),
  expiration: int("expiration").notNull(),
});

export const cacheLocks = mysqlTable("cache_locks", {
  key: varchar("key", { length: 255 }).primaryKey(),
  owner: varchar("owner", { length: 255 }).notNull(),
  expiration: int("expiration").notNull(),
});

export const jobs = mysqlTable(
  "jobs",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    queue: varchar("queue", { length: 255 }).notNull(),
    payload: longtext("payload").notNull(),
    attempts: tinyint("attempts").notNull(),
    reservedAt: int("reserved_at"),
    availableAt: int("available_at").notNull(),
    createdAt: int("created_at").notNull(),
  },
  (t) => [index("jobs_queue_index").on(t.queue)]
);

export const jobBatches = mysqlTable("job_batches", {
  id: varchar("id", { length: 255 }).primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  totalJobs: int("total_jobs").notNull(),
  pendingJobs: int("pending_jobs").notNull(),
  failedJobs: int("failed_jobs").notNull(),
  failedJobIds: longtext("failed_job_ids").notNull(),
  options: mediumtext("options"),
  cancelledAt: int("cancelled_at"),
  createdAt: int("created_at").notNull(),
  finishedAt: int("finished_at"),
});

export const failedJobs = mysqlTable(
  "failed_jobs",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    uuid: varchar("uuid", { length: 255 }).notNull(),
    connection: text("connection").notNull(),
    queue: text("queue").notNull(),
    payload: longtext("payload").notNull(),
    exception: longtext("exception").notNull(),
    failedAt: timestamp("failed_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [uniqueIndex("failed_jobs_uuid_unique").on(t.uuid)]
);

export const personalAccessTokens = mysqlTable(
  "personal_access_tokens",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    tokenableType: varchar("tokenable_type", { length: 255 }).notNull(),
    tokenableId: bigint("tokenable_id", { mode: "number" }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    token: varchar("token", { length: 64 }).notNull(),
    abilities: text("abilities"),
    lastUsedAt: timestamp("last_used_at"),
    expiresAt: timestamp("expires_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("personal_access_tokens_token_unique").on(t.token),
    index("personal_access_tokens_tokenable_type_tokenable_id_index").on(
      t.tokenableType,
      t.tokenableId
    ),
    index("personal_access_tokens_expires_at_index").on(t.expiresAt),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Audit log (added for S4 defense-in-depth)
// ─────────────────────────────────────────────────────────────────────────────

export const auditLogs = mysqlTable(
  "audit_logs",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }),
    action: varchar("action", { length: 100 }).notNull(),
    ipAddress: varchar("ip_address", { length: 45 }),
    metadata: json("metadata"),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [
    index("audit_logs_user_id_index").on(t.userId),
    index("audit_logs_action_index").on(t.action),
    index("audit_logs_created_at_index").on(t.createdAt),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Package payments (Razorpay audit trail for plan purchases)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Insert-only record of every package purchase attempt. The authoritative
 * access expiry stays `users.trial_ends_at` (extended on verified payment);
 * this table exists so super-admin can audit who paid what, when, and for
 * which Razorpay order.
 */
export const packagePayments = mysqlTable(
  "package_payments",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    /**
     * Account that actually paid. Same as `userId` for the doctor-tier
     * checkout and for every row created before migration 0023; a business
     * owner pays for their practice's anchor doctor, so the two differ there.
     */
    buyerId: bigint("buyer_id", { mode: "number" }),
    packageId: varchar("package_id", { length: 50 }).notNull(),
    packageName: varchar("package_name", { length: 255 }).notNull(),
    /** Monthly or yearly billing period chosen at checkout. */
    period: mysqlEnum("period", ["monthly", "yearly"]).notNull(),
    /** Amount in paise (Razorpay's currency unit). */
    amount: int("amount").notNull(),
    status: mysqlEnum("status", ["created", "paid", "failed"]).notNull().default("created"),
    razorpayOrderId: varchar("razorpay_order_id", { length: 100 }).notNull(),
    razorpayPaymentId: varchar("razorpay_payment_id", { length: 100 }),
    razorpaySignature: varchar("razorpay_signature", { length: 255 }),
    /** Access expiry extended to (paid rows only) — informational. */
    accessUntil: timestamp("access_until"),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("package_payments_user_id_index").on(t.userId),
    uniqueIndex("package_payments_order_id_unique").on(t.razorpayOrderId),
  ]
);

/**
 * The purchasable package catalog — edited by the super admin (create/
 * edit/deactivate with per-feature selection); the checkout, pricing page
 * and entitlements gates all read it. Migration 0050 seeds the three
 * bootstrap plans so legacy `package_id` values keep resolving.
 */
export const packages = mysqlTable("packages", {
  /** Stable slug used in checkout + package_payments (e.g. "package-1"). */
  id: varchar("id", { length: 50 }).primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  /** Razorpay amounts in paise. */
  monthlyAmount: int("monthly_amount").notNull(),
  yearlyAmount: int("yearly_amount").notNull(),
  /** Practice staff accounts the plan may create. */
  staffSeats: int("staff_seats").notNull().default(1),
  /** Custom roles + staff permission management. */
  roleManagement: boolean("role_management").notNull().default(false),
  /** Lab-vendor management (multi-vendor lab test bookings). */
  multiVendorLabTests: boolean("multi_vendor_lab_tests").notNull().default(false),
  /** Inactive packages vanish from the live pricing page; existing buyers keep their access. */
  isActive: boolean("is_active").notNull().default(true),
  /** Marketing badge ("✦ Most Popular"), rendered on the pricing card. */
  badge: varchar("badge", { length: 100 }),
  sortOrder: int("sort_order").notNull().default(0),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

// ─────────────────────────────────────────────────────────────────────────────
// In-app notifications (P7.5)
// ─────────────────────────────────────────────────────────────────────────────

export const notifications = mysqlTable(
  "notifications",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    message: text("message"),
    type: varchar("type", { length: 50 }).default("info"),
    link: varchar("link", { length: 255 }),
    read: boolean("is_read").default(false),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("notifications_user_id_index").on(t.userId),
    index("notifications_read_index").on(t.read),
    index("notifications_created_at_index").on(t.createdAt),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Web Push subscriptions (PWA — background notifications for SOS etc.)
// ─────────────────────────────────────────────────────────────────────────────

export const pushSubscriptions = mysqlTable(
  "push_subscriptions",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    endpoint: text("endpoint").notNull(),
    auth: varchar("auth", { length: 255 }).notNull(),
    p256dh: varchar("p256dh", { length: 255 }).notNull(),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [
    index("push_subscriptions_user_id_index").on(t.userId),
    // One row per subscription: duplicate rows would deliver every SOS alert
    // twice (see drizzle/0016_push_subscription_unique.sql).
    uniqueIndex("push_subscriptions_endpoint_unique").on(t.endpoint),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Native push device tokens (React Native app — FCM/APNs via Expo)
// ─────────────────────────────────────────────────────────────────────────────

export const deviceTokens = mysqlTable(
  "device_tokens",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    /** "ios" | "android" — recorded for diagnostics and providerAudits. */
    platform: varchar("platform", { length: 16 }).notNull(),
    /** Opaque provider token; unique so re-registering can't duplicate an alert. */
    token: varchar("token", { length: 512 }).notNull(),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("device_tokens_user_id_index").on(t.userId),
    // One row per device: the same phone re-authenticating (or two accounts
    // signed in on it) must not deliver every SOS alert twice.
    uniqueIndex("device_tokens_token_unique").on(t.token),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Settings
// ─────────────────────────────────────────────────────────────────────────────

export const mailSettings = mysqlTable("mail_settings", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  mailer: varchar("mailer", { length: 255 }).default("smtp"),
  host: varchar("host", { length: 255 }),
  port: int("port"),
  username: varchar("username", { length: 255 }),
  password: varchar("password", { length: 255 }),
  encryption: varchar("encryption", { length: 255 }),
  fromAddress: varchar("from_address", { length: 255 }),
  fromName: varchar("from_name", { length: 255 }),
  /** Last SMTP send outcome, persisted so the Email Setup page can show the
      admin WHY mail is failing without server-log access (migration 0047). */
  lastError: varchar("last_error", { length: 500 }),
  lastAttemptAt: timestamp("last_attempt_at"),
  lastSuccessAt: timestamp("last_success_at"),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

export const companySettings = mysqlTable("company_settings", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  companyName: varchar("company_name", { length: 255 }),
  companyShortName: varchar("company_short_name", { length: 255 }),
  companyTagline: varchar("company_tagline", { length: 255 }),
  companyDescription: text("company_description"),
  lightLogo: varchar("light_logo", { length: 255 }),
  darkLogo: varchar("dark_logo", { length: 255 }),
  favicon: varchar("favicon", { length: 255 }),
  companyEmail1: varchar("company_email1", { length: 255 }),
  companyEmail2: varchar("company_email2", { length: 255 }),
  companyMobile1: varchar("company_mobile1", { length: 255 }),
  companyMobile2: varchar("company_mobile2", { length: 255 }),
  companyWhatsapp1: varchar("company_whatsapp1", { length: 255 }),
  companyWhatsapp2: varchar("company_whatsapp2", { length: 255 }),
  facebook: varchar("facebook", { length: 255 }),
  twitter: varchar("twitter", { length: 255 }),
  linkedin: varchar("linkedin", { length: 255 }),
  instagram: varchar("instagram", { length: 255 }),
  pintrest: varchar("pintrest", { length: 255 }),
  map: varchar("map", { length: 255 }),
  companyAddress1: text("company_address1"),
  companyAddress2: text("company_address2"),
  currencyName: varchar("currency_name", { length: 255 }),
  currencySymbol: varchar("currency_symbol", { length: 255 }),
  defaultTrialDays: int("default_trial_days").default(15),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

// ─────────────────────────────────────────────────────────────────────────────
// Appointments
// ─────────────────────────────────────────────────────────────────────────────

export const appointments = mysqlTable(
  "appointments",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    patientId: bigint("patient_id", { mode: "number" }),
    patientString: varchar("patient_string", { length: 255 }),
    date: date("date", { mode: "string" }).notNull(),
    time: varchar("time", { length: 30 }).notNull(),
    caseType: mysqlEnum("case_type", [
      "clinical_visit",
      "home_visit",
      "online_visit",
      "on_call_visit",
    ])
      .default("clinical_visit")
      .notNull(),
    bloodGroup: varchar("blood_group", { length: 255 }),
    bp: varchar("bp", { length: 255 }),
    weight: decimal("weight", { precision: 5, scale: 2 }),
    height: decimal("height", { precision: 5, scale: 2 }),
    remarks: text("remarks"),
    note: text("note"),
    consentType: mysqlEnum("consent_type", [
      "otp",
      "consent",
      "upload",
      "skipped",
      "email",
    ]),
    consentValue: varchar("consent_value", { length: 255 }),
    consentFile: varchar("consent_file", { length: 255 }),
    mobileNumber: varchar("mobile_number", { length: 255 }),
    /**
     * Invariant A (spec audit 2026-12, migration 0030): who booked this
     * appointment. 'DOCTOR' is deliberately absent — doctors never create
     * appointments, and the DB CHECK is the last wall behind the permission
     * revoke (0019) and the action-level hard-reject.
     * NULL = legacy row written before the column existed.
     */
    bookedByRole: mysqlEnum("booked_by_role", ["RECEPTIONIST", "PATIENT", "OWNER"]),
    status: mysqlEnum("status", [
      "pending",
      "pending_consent",
      "confirmed",
      "checked_in",
      "completed",
      "cancelled",
      "no_show",
    ])
      .default("pending")
      .notNull(),
    reason: text("reason"),
    intakeNotes: text("intake_notes"),
    /** How the visit will be paid (booking audit round 3, item 1) —
        "vendor" = Pay to Vendor; null = legacy row / pay at desk. */
    paymentMethod: varchar("payment_method", { length: 50 }),
    checkedInAt: timestamp("checked_in_at"),
    noShowAt: timestamp("no_show_at"),
    reminderSentAt: timestamp("reminder_sent_at"),
    clinicId: bigint("clinic_id", { mode: "number" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("appointments_doctor_id_foreign").on(t.doctorId),
    index("appointments_patient_id_foreign").on(t.patientId),
    index("appointments_doctor_id_date_index").on(t.doctorId, t.date),
    index("appointments_doctor_id_date_time_index").on(t.doctorId, t.date, t.time),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    foreignKey({
      columns: [t.clinicId],
      foreignColumns: [doctorClinics.id],
    }).onDelete("set null"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Masters (symptoms, examinations, diagnoses, lab tests, medicines)
// ─────────────────────────────────────────────────────────────────────────────

export const symptoms = mysqlTable("symptoms", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

export const examinations = mysqlTable("examinations", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

export const diagnoses = mysqlTable("diagnoses", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

export const labTests = mysqlTable("lab_tests", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

export const medicines = mysqlTable("medicines", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  name: varchar("name", { length: 255 }).notNull(),
  strength: varchar("strength", { length: 255 }),
  form: varchar("form", { length: 255 }).default("Tablet"),
  unit: varchar("unit", { length: 255 }).default("mg"),
  quantityAvailable: int("quantity_available").notNull().default(0),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

// ─────────────────────────────────────────────────────────────────────────────
// Clinics & Schedules
// ─────────────────────────────────────────────────────────────────────────────

export const doctorClinics = mysqlTable(
  "doctor_clinics",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    /**
     * The clinic's OWNER (reevaluation D2, 2026-12): this row IS the clinic —
     * its location, fee, geo and schedule all live here, and `doctorId` is
     * the doctor who owns it. Membership of OTHER doctors at this clinic is a
     * separate table (`clinic_doctors`). Scope = members ∪ owners — see
     * getPracticeDoctorIds / doctorIdsForClinics.
     */
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    clinicName: varchar("clinic_name", { length: 255 }).notNull(),
    addressType: mysqlEnum("address_type", ["manual", "map"]).default("manual"),
    /** ABDM Health Facility Registry id (migration 0037, ADR 002 Phase 0) — e.g. "IN0512345678". */
    hfrId: varchar("hfr_id", { length: 64 }),
    // Nullable since 0057: auto-provisioning must never fabricate an address
    // ("SkoraCare Health Center") for a clinic the doctor never configured.
    address: text("address"),
    latitude: decimal("latitude", { precision: 10, scale: 7 }),
    longitude: decimal("longitude", { precision: 10, scale: 7 }),
    // Nullable since 0057: the old provisioning wrote a fake
    // "+91 98765 43210" when the doctor had no phone — a dialable lie.
    phone: varchar("phone", { length: 255 }),
    consultationFee: decimal("consultation_fee", { precision: 8, scale: 2 }),
    clinicLogo: varchar("clinic_logo", { length: 255 }),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("doctor_clinics_doctor_id_is_active_index").on(t.doctorId, t.isActive),
    index("doctor_clinics_address_type_index").on(t.addressType),
    index("doctor_clinics_clinic_name_index").on(t.clinicName),
    index("doctor_clinics_is_active_index").on(t.isActive),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const doctorSchedules = mysqlTable(
  "doctor_schedules",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorClinicId: bigint("doctor_clinic_id", { mode: "number" }).notNull(),
    // Which doctor at the clinic this slot belongs to (per-doctor schedules on
    // shared clinics). Backfilled to the clinic owner for legacy rows.
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    dayOfWeek: mysqlEnum("day_of_week", [
      "monday",
      "tuesday",
      "wednesday",
      "thursday",
      "friday",
      "saturday",
      "sunday",
    ]).notNull(),
    startTime: varchar("start_time", { length: 255 }),
    endTime: varchar("end_time", { length: 255 }),
    slotDuration: int("slot_duration"),
    gapDuration: int("gap_duration"),
    sessionType: mysqlEnum("session_type", [
      "morning",
      "afternoon",
      "evening",
      "night",
      "full_day",
    ]).notNull(),
    maxPatients: int("max_patients").default(10),
    is24Hours: boolean("is_24_hours").default(false),
    breakStartTime: varchar("break_start_time", { length: 255 }),
    breakEndTime: varchar("break_end_time", { length: 255 }),
    durationHours: int("duration_hours").default(0),
    durationMinutes: int("duration_minutes").default(0),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("doctor_schedules_doctor_clinic_id_day_of_week_index").on(
      t.doctorClinicId,
      t.dayOfWeek
    ),
    index("doctor_schedules_is_active_index").on(t.isActive),
    index("doctor_schedules_session_type_index").on(t.sessionType),
    index("doctor_schedules_is_24_hours_index").on(t.is24Hours),
    index("doctor_schedules_day_of_week_index").on(t.dayOfWeek),
    foreignKey({
      columns: [t.doctorClinicId],
      foreignColumns: [doctorClinics.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

/**
 * Doctors practicing at a clinic (many-to-many). The clinic OWNER always has
 * a row here too — "doctors of a clinic" is a single query over this table,
 * no implicit-owner special cases.
 */
export const clinicDoctors = mysqlTable(
  "clinic_doctors",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    /**
     * Membership rows (reevaluation D2, 2026-12): a doctor PRACTICING at a
     * clinic owned by someone else. The clinic entity itself is
     * `doctor_clinics` (whose doctorId is the owner, not a member). Staff
     * read/write scope unions these members with the clinic owners.
     */
    clinicId: bigint("clinic_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("clinic_doctors_clinic_doctor_unique").on(t.clinicId, t.doctorId),
    index("clinic_doctors_doctor_id_index").on(t.doctorId),
    foreignKey({
      columns: [t.clinicId],
      foreignColumns: [doctorClinics.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const doctorConsultPdfs = mysqlTable(
  "doctor_consult_pdfs",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    pdfPath: varchar("pdf_path", { length: 255 }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("doctor_consult_pdfs_doctor_id_unique").on(t.doctorId),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Blogs
// ─────────────────────────────────────────────────────────────────────────────

export const categories = mysqlTable(
  "categories",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("categories_name_unique").on(t.name),
    uniqueIndex("categories_slug_unique").on(t.slug),
  ]
);

export const blogs = mysqlTable(
  "blogs",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    categoryId: bigint("category_id", { mode: "number" }).notNull(),
    title: varchar("title", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull(),
    shortcontent: text("shortcontent").notNull(),
    content: text("content").notNull(),
    image: varchar("image", { length: 255 }),
    status: boolean("status").default(true),
    publishAt: timestamp("publish_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("blogs_slug_unique").on(t.slug),
    index("blogs_category_id_foreign").on(t.categoryId),
    foreignKey({
      columns: [t.categoryId],
      foreignColumns: [categories.id],
    }).onDelete("cascade"),
  ]
);

export const blogImages = mysqlTable(
  "blog_images",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    blogId: bigint("blog_id", { mode: "number" }).notNull(),
    image: varchar("image", { length: 255 }).notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("blog_images_blog_id_foreign").on(t.blogId),
    foreignKey({
      columns: [t.blogId],
      foreignColumns: [blogs.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Transactions (unified income/expense)
// ─────────────────────────────────────────────────────────────────────────────

export const incomeTypes = mysqlTable(
  "income_types",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    name: varchar("name", { length: 150 }).notNull(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("income_types_user_id_name_index").on(t.userId, t.name),
    // DB enforces live-name uniqueness via generated column (user_id, active_name);
    // schema.ts declares the raw column for parity.
    // ponytail: generated columns unsupported in drizzle-kit 0.45 schema def — add when supported.
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const expenseTypes = mysqlTable(
  "expense_types",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    name: varchar("name", { length: 150 }).notNull(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("expense_types_user_id_name_index").on(t.userId, t.name),
    // DB enforces live-name uniqueness via generated column (user_id, active_name);
    // ponytail: generated columns unsupported in drizzle-kit 0.45 schema def — add when supported.
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const billings = mysqlTable(
  "billings",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    billNumber: varchar("bill_number", { length: 50 }).notNull(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    billingTypeId: bigint("billing_type_id", { mode: "number" }).notNull(),
    appointmentId: bigint("appointment_id", { mode: "number" }),
    consultationId: bigint("consultation_id", { mode: "number" }),
    testBookingId: bigint("test_booking_id", { mode: "number" }),
    totalAmount: decimal("total_amount", { precision: 12, scale: 2 }).notNull(),
    receivedAmount: decimal("received_amount", { precision: 12, scale: 2 }).default("0"),
    pendingAmount: decimal("pending_amount", { precision: 12, scale: 2 }).default("0"),
    paymentMethod: mysqlEnum("payment_method", ["upi", "cash", "card", "netbanking", "credit", "vendor"]),
    paymentDetails: json("payment_details"),
    status: mysqlEnum("status", ["pending", "partial", "paid", "refunded"]).default("pending"),
    notes: text("notes"),
    /** Insurance / payer tracking (self-pay by default). */
    insuranceProvider: varchar("insurance_provider", { length: 255 }),
    policyNumber: varchar("policy_number", { length: 100 }),
    memberId: varchar("member_id", { length: 100 }),
    claimStatus: mysqlEnum("claim_status", [
      "not_submitted",
      "submitted",
      "accepted",
      "denied",
      "paid",
    ])
      .default("not_submitted")
      .notNull(),
    claimReference: varchar("claim_reference", { length: 100 }),
    diagnosisCodes: text("diagnosis_codes"),
    procedureCodes: text("procedure_codes"),
    /** Discount & tax for invoice totals. */
    discountAmount: decimal("discount_amount", { precision: 12, scale: 2 }).default("0"),
    taxAmount: decimal("tax_amount", { precision: 12, scale: 2 }).default("0"),
    /**
     * GST invoice fields (migration 0033, remediation S7). Tax-INCLUSIVE:
     * total_amount is what the patient pays; when gst_rate > 0 the tax is
     * backed out of it and split CGST/SGST equally (intra-state). Healthcare
     * consultation is GST-exempt → default rate 0. seller_gstin is
     * snapshotted from businesses.gstin at write time.
     */
    gstRate: decimal("gst_rate", { precision: 5, scale: 2 }).default("0").notNull(),
    cgstAmount: decimal("cgst_amount", { precision: 12, scale: 2 }).default("0").notNull(),
    sgstAmount: decimal("sgst_amount", { precision: 12, scale: 2 }).default("0").notNull(),
    igstAmount: decimal("igst_amount", { precision: 12, scale: 2 }).default("0").notNull(),
    sellerGstin: varchar("seller_gstin", { length: 15 }),
    placeOfSupply: varchar("place_of_supply", { length: 50 }),
    /** Refund tracking. */
    refundedAmount: decimal("refunded_amount", { precision: 12, scale: 2 }).default("0"),
    billDate: date("bill_date", { mode: "string" }).notNull(),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("billings_bill_number_unique").on(t.billNumber),
    index("idx_bill_doctor_date").on(t.doctorId, t.billDate),
    index("idx_bill_patient").on(t.patientId),
    index("idx_bill_doctor_status").on(t.doctorId, t.status),
    index("idx_bill_appointment").on(t.appointmentId),
    index("idx_bill_test_booking").on(t.testBookingId),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.billingTypeId],
      foreignColumns: [billingTypes.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.appointmentId],
      foreignColumns: [appointments.id],
    }).onDelete("set null"),
    foreignKey({
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("set null"),
    foreignKey({
      columns: [t.testBookingId],
      foreignColumns: [testBookings.id],
    }).onDelete("set null"),
  ]
);

/**
 * Owner/doctor commission split ledger (migration 0032, spec Flow 5).
 *
 * ONE row per paid bill (UNIQUE billing_id), written idempotently by
 * `recordLedgerSplit` at every point a bill reaches `paid`. The commission
 * percent is snapshotted from `businesses.commission_percent`; doctor_payout
 * is the residual so the money columns always sum exactly. `status` starts
 * PENDING — it is the split computed at rest, not the cash movement;
 * Razorpay Route settlement lands later on `razorpay_transfer_id`.
 *
 * TWO-LEDGER INVARIANT (reevaluation D3, 2026-12): this table is the
 * PLATFORM SPLIT — one settlement row per bill, never per payment event.
 * Practice bookkeeping (per-collection events, partial payments, expenses
 * with receipts) lives in `transactions`. The two are not duplicates:
 * different granularity, different audience. Do not "consolidate" one into
 * the other — a per-bill ledger cannot represent partial-payment history.
 */
export const ledgerTransactions = mysqlTable(
  "ledger_transactions",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    billingId: bigint("billing_id", { mode: "number" }).notNull(),
    caseType: mysqlEnum("case_type", ["OPD", "SOS"]).notNull(),
    businessId: bigint("business_id", { mode: "number" }),
    clinicId: bigint("clinic_id", { mode: "number" }),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    grossAmount: decimal("gross_amount", { precision: 12, scale: 2 }).notNull(),
    taxAmount: decimal("tax_amount", { precision: 12, scale: 2 }).default("0").notNull(),
    netAmount: decimal("net_amount", { precision: 12, scale: 2 }).notNull(),
    commissionPercent: decimal("commission_percent", { precision: 5, scale: 2 }).default("0").notNull(),
    ownerCommission: decimal("owner_commission", { precision: 12, scale: 2 }).default("0").notNull(),
    doctorPayout: decimal("doctor_payout", { precision: 12, scale: 2 }).default("0").notNull(),
    status: mysqlEnum("status", ["PENDING", "SETTLED", "REVERSED"]).default("PENDING").notNull(),
    razorpayTransferId: varchar("razorpay_transfer_id", { length: 64 }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
    settledAt: timestamp("settled_at"),
  },
  (t) => [
    uniqueIndex("ledger_transactions_billing_unique").on(t.billingId),
    index("ledger_transactions_business_status_index").on(t.businessId, t.status),
    index("ledger_transactions_doctor_index").on(t.doctorId),
    index("ledger_transactions_case_type_index").on(t.caseType),
    foreignKey({
      columns: [t.billingId],
      foreignColumns: [billings.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.businessId],
      foreignColumns: [businesses.id],
    }).onDelete("set null"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const transactions = mysqlTable(
  "transactions",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    /**
     * Practice bookkeeping journal (reevaluation D3, 2026-12): per-payment
     * EVENT rows for bills (type 1, billingId set — partial payments produce
     * one row per collection) plus manual/legacy income and expense rows
     * (type 2) with receipts and approval workflow. NOT a duplicate of
     * `ledger_transactions`, which is the platform split (one row per bill).
     * See the TWO-LEDGER INVARIANT comment there.
     */
    userId: bigint("user_id", { mode: "number" }).notNull(),
    type: tinyint("type", { unsigned: true }).notNull(),
    incomeTypeId: bigint("income_type_id", { mode: "number" }),
    expenseTypeId: bigint("expense_type_id", { mode: "number" }),
    amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
    date: date("date", { mode: "string" }).notNull(),
    status: mysqlEnum("status", ["approved", "unapproved", "pending"]).default("approved"),
    billingId: bigint("billing_id", { mode: "number" }),
    referenceNumber: varchar("reference_number", { length: 100 }),
    paymentMethod: varchar("payment_method", { length: 50 }),
    description: text("description"),
    createdBy: varchar("created_by", { length: 150 }).notNull(),
    filePath: varchar("file_path", { length: 255 }),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("idx_tx_user_type").on(t.userId, t.type),
    index("idx_tx_user_date").on(t.userId, t.date),
    index("idx_tx_user_status").on(t.userId, t.status),
    index("idx_tx_billing").on(t.billingId),
    index("idx_tx_type_status_user").on(t.type, t.status, t.userId),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.incomeTypeId],
      foreignColumns: [incomeTypes.id],
    }).onDelete("set null"),
    foreignKey({
      columns: [t.expenseTypeId],
      foreignColumns: [expenseTypes.id],
    }).onDelete("set null"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Vendors & Test Bookings
// ─────────────────────────────────────────────────────────────────────────────

export const vendors = mysqlTable(
  "vendors",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    mobile: varchar("mobile", { length: 255 }).notNull(),
    email: varchar("email", { length: 255 }).notNull(),
    address: text("address").notNull(),
    status: boolean("status").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("vendors_doctor_id_foreign").on(t.doctorId),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const tests = mysqlTable(
  "tests",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    price: decimal("price", { precision: 10, scale: 2 }).default("0"),
    status: boolean("status").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("tests_doctor_id_foreign").on(t.doctorId),
    // One active + one inactive row per (doctor,name): blocks duplicate active names.
    uniqueIndex("tests_doctor_name_status_unique").on(t.doctorId, t.name, t.status),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const testBookings = mysqlTable(
  "test_bookings",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    vendorId: bigint("vendor_id", { mode: "number" }).notNull(),
    bookingDate: datetime("booking_date").default(sql`CURRENT_TIMESTAMP`),
    bookingTime: time("booking_time"),
    tests: json("tests"),
    totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).default("0"),
    paymentMethod: varchar("payment_method", { length: 255 }),
    paymentAmount: decimal("payment_amount", { precision: 10, scale: 2 }).default("0"),
    paymentDate: date("payment_date", { mode: "string" }),
    paymentDetails: json("payment_details"),
    status: mysqlEnum("status", ["pending", "in-progress", "completed", "cancelled"]).default(
      "pending"
    ),
    notes: text("notes"),
    uploadLinkToken: varchar("upload_link_token", { length: 255 }),
    uploadedFilePath: varchar("uploaded_file_path", { length: 255 }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("test_bookings_doctor_id_foreign").on(t.doctorId),
    index("test_bookings_patient_id_foreign").on(t.patientId),
    index("test_bookings_vendor_id_foreign").on(t.vendorId),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.vendorId],
      foreignColumns: [vendors.id],
    }).onDelete("cascade"),
  ]
);

export const testBookingTest = mysqlTable(
  "test_booking_test",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    testBookingId: bigint("test_booking_id", { mode: "number" }).notNull(),
    testId: bigint("test_id", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("test_booking_test_test_booking_id_foreign").on(t.testBookingId),
    index("test_booking_test_test_id_foreign").on(t.testId),
    foreignKey({
      columns: [t.testBookingId],
      foreignColumns: [testBookings.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.testId],
      foreignColumns: [tests.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Billing types
// ─────────────────────────────────────────────────────────────────────────────

export const billingTypes = mysqlTable(
  "billing_types",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    defaultAmount: decimal("default_amount", { precision: 10, scale: 2 }).default("0"),
    description: text("description"),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("billing_types_doctor_id_foreign").on(t.doctorId),
    // One active + one inactive row per (doctor,name): blocks duplicate active names.
    uniqueIndex("billing_types_doctor_name_active_unique").on(t.doctorId, t.name, t.isActive),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Chat
// ─────────────────────────────────────────────────────────────────────────────

export const chatRooms = mysqlTable(
  "chat_rooms",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    type: varchar("type", { length: 255 }).default("group"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [uniqueIndex("chat_rooms_name_unique").on(t.name)]
);

export const messages = mysqlTable(
  "messages",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    chatRoomId: bigint("chat_room_id", { mode: "number" }),
    senderId: bigint("sender_id", { mode: "number" }).notNull(),
    content: text("content").notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }),
    timestamp: timestamp("timestamp").notNull(),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("messages_chat_room_id_foreign").on(t.chatRoomId),
    index("messages_sender_id_foreign").on(t.senderId),
    index("messages_doctor_id_foreign").on(t.doctorId),
    index("messages_timestamp_index").on(t.timestamp),
    foreignKey({
      columns: [t.chatRoomId],
      foreignColumns: [chatRooms.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.senderId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("set null"),
  ]
);

export const userChatSettings = mysqlTable(
  "user_chat_settings",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    chatRoomId: bigint("chat_room_id", { mode: "number" }).notNull(),
    muted: boolean("muted").default(false),
    lastClearedAt: timestamp("last_cleared_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("user_chat_settings_user_id_foreign").on(t.userId),
    index("user_chat_settings_chat_room_id_foreign").on(t.chatRoomId),
    uniqueIndex("user_chat_settings_user_room_unique").on(t.userId, t.chatRoomId),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.chatRoomId],
      foreignColumns: [chatRooms.id],
    }).onDelete("cascade"),
  ]
);

export const favorites = mysqlTable(
  "favorites",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    messageId: bigint("message_id", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("favorites_user_id_foreign").on(t.userId),
    index("favorites_message_id_foreign").on(t.messageId),
    uniqueIndex("favorites_user_message_unique").on(t.userId, t.messageId),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.messageId],
      foreignColumns: [messages.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Consultations
// ─────────────────────────────────────────────────────────────────────────────

export const consultations = mysqlTable(
  "consultations",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    appointmentId: bigint("appointment_id", { mode: "number" }),
    consultationDate: timestamp("consultation_date").default(sql`CURRENT_TIMESTAMP`),
    symptomsNote: text("symptoms_note"),
    examinationNote: text("examination_note"),
    diagnosisNote: text("diagnosis_note"),
    labNote: text("lab_note"),
    medicalHistory: text("medical_history"),
    privateNotes: text("private_notes"),
    medicalRecords: text("medical_records"),
    labResults: text("lab_results"),
    medicationsNote: text("medications_note"),
    additionalInfo: json("additional_info"),
    followUpDate: varchar("follow_up_date", { length: 255 }),
    additionalNotes: text("additional_notes"),
    followUpStatus: varchar("follow_up_status", { length: 255 }).default("pending"),
    followUpComment: text("follow_up_comment"),
    /** e-prescription issuance lifecycle (distinct from consultation record). */
    prescriptionStatus: mysqlEnum("prescription_status", [
      "draft",
      "signed",
      "issued",
      "cancelled",
      "amended",
    ])
      .default("draft")
      .notNull(),
    signedAt: timestamp("signed_at"),
    signedByDoctorId: bigint("signed_by_doctor_id", { mode: "number" }),
    issuedAt: timestamp("issued_at"),
    prescriptionCancelledAt: timestamp("prescription_cancelled_at"),
    cancellationReason: text("cancellation_reason"),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("consultations_patient_id_doctor_id_index").on(t.patientId, t.doctorId),
    index("consultations_consultation_date_index").on(t.consultationDate),
    index("consultations_patient_id_foreign").on(t.patientId),
    index("consultations_doctor_id_foreign").on(t.doctorId),
    index("consultations_appointment_id_foreign").on(t.appointmentId),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.appointmentId],
      foreignColumns: [appointments.id],
    }).onDelete("set null"),
  ]
);

/**
 * Follow-up reminders — receptionist/doctor-created follow-up call list
 * entries (distinct from consultation follow-ups, which live on the
 * consultations row). Shown on the doctor/receptionist/admin Follow-ups page.
 */
export const followUpReminders = mysqlTable(
  "follow_up_reminders",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    followUpDate: date("follow_up_date", { mode: "string" }).notNull(),
    note: text("note"),
    status: varchar("status", { length: 255 }).default("pending"),
    createdBy: bigint("created_by", { mode: "number" }).notNull(),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("follow_up_reminders_doctor_id_index").on(t.doctorId),
    index("follow_up_reminders_patient_id_index").on(t.patientId),
    index("follow_up_reminders_follow_up_date_index").on(t.followUpDate),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.createdBy],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const consultationSymptoms = mysqlTable(
  "consultation_symptoms",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    consultationId: bigint("consultation_id", { mode: "number" }).notNull(),
    symptom: varchar("symptom", { length: 255 }).notNull(),
    note: text("note"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("consultation_symptoms_consultation_id_foreign").on(t.consultationId),
    foreignKey({
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("cascade"),
  ]
);

export const consultationExaminations = mysqlTable(
  "consultation_examinations",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    consultationId: bigint("consultation_id", { mode: "number" }).notNull(),
    examinationName: varchar("examination_name", { length: 255 }).notNull(),
    note: text("note"),
    order: int("order").default(0),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("consultation_examinations_consultation_id_foreign").on(t.consultationId),
    foreignKey({
      name: "c_examinations_consultation_id_fk",
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("cascade"),
  ]
);

export const consultationDiagnoses = mysqlTable(
  "consultation_diagnoses",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    consultationId: bigint("consultation_id", { mode: "number" }).notNull(),
    diagnosisName: varchar("diagnosis_name", { length: 255 }).notNull(),
    note: text("note"),
    order: int("order").default(0),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("consultation_diagnoses_consultation_id_foreign").on(t.consultationId),
    foreignKey({
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("cascade"),
  ]
);

export const consultationLabTests = mysqlTable(
  "consultation_lab_tests",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    consultationId: bigint("consultation_id", { mode: "number" }).notNull(),
    labTestName: varchar("lab_test_name", { length: 255 }).notNull(),
    note: text("note"),
    order: int("order").default(0),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("consultation_lab_tests_consultation_id_foreign").on(t.consultationId),
    foreignKey({
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("cascade"),
  ]
);

export const consultationMedications = mysqlTable(
  "consultation_medications",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    consultationId: bigint("consultation_id", { mode: "number" }).notNull(),
    medicineName: varchar("medicine_name", { length: 255 }).notNull(),
    dose: varchar("dose", { length: 255 }),
    frequency: varchar("frequency", { length: 255 }),
    whenToTake: varchar("when_to_take", { length: 255 }),
    duration: varchar("duration", { length: 255 }),
    note: text("note"),
    refills: int("refills").default(0),
    order: int("order").default(0),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("consultation_medications_consultation_id_foreign").on(t.consultationId),
    foreignKey({
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("cascade"),
  ]
);

export const consultationPrescriptionUploads = mysqlTable(
  "consultation_prescription_uploads",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    consultationId: bigint("consultation_id", { mode: "number" }),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    filePath: varchar("file_path", { length: 255 }).notNull(),
    fileType: varchar("file_type", { length: 255 }),
    notes: text("notes"),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("consultation_prescription_uploads_patient_id_doctor_id_index").on(
      t.patientId,
      t.doctorId
    ),
    index("consultation_prescription_uploads_consultation_id_index").on(t.consultationId),
    foreignKey({
      name: "c_prescription_uploads_consultation_id_fk",
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("set null"),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Consents
// ─────────────────────────────────────────────────────────────────────────────

export const appointmentConsultConsents = mysqlTable(
  "appointment_consult_consents",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    appointmentId: bigint("appointment_id", { mode: "number" }),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull(),
    isAccepted: boolean("is_accepted").default(false),
    isRejected: boolean("is_rejected").default(false),
    rejectedAt: timestamp("rejected_at"),
    consentFile: varchar("consent_file", { length: 255 }),
    acceptedAt: timestamp("accepted_at"),
    status: mysqlEnum("status", [
      "pending",
      "pending_consent",
      "confirmed",
      "completed",
      "cancelled",
    ])
      .default("pending")
      .notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("appointment_consult_consents_appointment_id_unique").on(t.appointmentId),
    uniqueIndex("appointment_consult_consents_slug_unique").on(t.slug),
    index("appointment_consult_consents_doctor_id_foreign").on(t.doctorId),
    index("appointment_consult_consents_patient_id_foreign").on(t.patientId),
    foreignKey({
      name: "consents_appointment_id_fk",
      columns: [t.appointmentId],
      foreignColumns: [appointments.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Roles & Permissions (spatie/laravel-permission compatible)
// ─────────────────────────────────────────────────────────────────────────────

export const permissions = mysqlTable(
  "permissions",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    parentId: bigint("parent_id", { mode: "number" }),
    name: varchar("name", { length: 255 }).notNull(),
    guardName: varchar("guard_name", { length: 255 }).notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("permissions_name_guard_name_unique").on(t.name, t.guardName),
    index("permissions_parent_id_foreign").on(t.parentId),
    foreignKey({
      columns: [t.parentId],
      foreignColumns: [t.id],
    }).onDelete("cascade"),
  ]
);

export const roles = mysqlTable(
  "roles",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    name: varchar("name", { length: 255 }).notNull(),
    guardName: varchar("guard_name", { length: 255 }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("roles_name_guard_name_unique").on(t.name, t.guardName),
    index("roles_doctor_id_index").on(t.doctorId),
  ]
);

export const modelHasPermissions = mysqlTable(
  "model_has_permissions",
  {
    permissionId: bigint("permission_id", { mode: "number" }).notNull(),
    modelType: varchar("model_type", { length: 255 }).notNull(),
    modelId: bigint("model_id", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.permissionId, t.modelId, t.modelType] }),
    index("model_has_permissions_model_id_model_type_index").on(t.modelId, t.modelType),
    foreignKey({
      columns: [t.permissionId],
      foreignColumns: [permissions.id],
    }).onDelete("cascade"),
  ]
);

export const modelHasRoles = mysqlTable(
  "model_has_roles",
  {
    roleId: bigint("role_id", { mode: "number" }).notNull(),
    modelType: varchar("model_type", { length: 255 }).notNull(),
    modelId: bigint("model_id", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.modelId, t.modelType] }),
    index("model_has_roles_model_id_model_type_index").on(t.modelId, t.modelType),
    foreignKey({
      columns: [t.roleId],
      foreignColumns: [roles.id],
    }).onDelete("cascade"),
  ]
);

export const roleHasPermissions = mysqlTable(
  "role_has_permissions",
  {
    permissionId: bigint("permission_id", { mode: "number" }).notNull(),
    roleId: bigint("role_id", { mode: "number" }).notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.permissionId, t.roleId] }),
    foreignKey({
      columns: [t.permissionId],
      foreignColumns: [permissions.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.roleId],
      foreignColumns: [roles.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Support
// ─────────────────────────────────────────────────────────────────────────────

export const supportTickets = mysqlTable(
  "support_tickets",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    subject: varchar("subject", { length: 255 }).notNull(),
    status: mysqlEnum("status", ["open", "closed"]).default("open"),
    priority: varchar("priority", { length: 20 }).default("normal"),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("support_tickets_user_id_index").on(t.userId),
    index("support_tickets_status_index").on(t.status),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const supportVideos = mysqlTable("support_videos", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  videoType: mysqlEnum("video_type", ["upload", "youtube"]).default("upload"),
  videoUrl: varchar("video_url", { length: 255 }),
  videoPath: varchar("video_path", { length: 255 }),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

export const supportTicketMessages = mysqlTable(
  "support_ticket_messages",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    supportTicketId: bigint("support_ticket_id", { mode: "number" }).notNull(),
    senderId: bigint("sender_id", { mode: "number" }).notNull(),
    message: text("message").notNull(),
    attachmentPath: varchar("attachment_path", { length: 255 }),
    attachmentType: varchar("attachment_type", { length: 255 }),
    isAdminReply: boolean("is_admin_reply").default(false),
    deletedAt: timestamp("deleted_at"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("support_ticket_messages_support_ticket_id_index").on(t.supportTicketId),
    index("support_ticket_messages_sender_id_foreign").on(t.senderId),
    foreignKey({
      name: "st_messages_ticket_id_fk",
      columns: [t.supportTicketId],
      foreignColumns: [supportTickets.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.senderId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Staff
// ─────────────────────────────────────────────────────────────────────────────

export const staffAttendances = mysqlTable(
  "staff_attendances",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    staffId: bigint("staff_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    date: date("date", { mode: "string" }).notNull(),
    status: varchar("status", { length: 255 }).notNull(),
    checkIn: time("check_in"),
    checkOut: time("check_out"),
    notes: text("notes"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("staff_attendances_staff_id_date_unique").on(t.staffId, t.date),
    index("staff_attendances_date_index").on(t.date),
    index("staff_attendances_doctor_id_index").on(t.doctorId),
    foreignKey({
      columns: [t.staffId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Landing page CMS
// ─────────────────────────────────────────────────────────────────────────────

export const landingSections = mysqlTable(
  "landing_sections",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    key: varchar("key", { length: 255 }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    title: varchar("title", { length: 255 }),
    subtitle: text("subtitle"),
    isActive: boolean("is_active").default(true),
    metadata: json("metadata"),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [uniqueIndex("landing_sections_key_unique").on(t.key)]
);

export const landingItems = mysqlTable(
  "landing_items",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    sectionKey: varchar("section_key", { length: 255 }).notNull(),
    title: varchar("title", { length: 255 }),
    description: text("description"),
    image: varchar("image", { length: 255 }),
    icon: varchar("icon", { length: 255 }),
    badge: varchar("badge", { length: 255 }),
    link: varchar("link", { length: 255 }),
    linkText: varchar("link_text", { length: 255 }),
    priceMonthly: decimal("price_monthly", { precision: 10, scale: 2 }),
    priceYearly: decimal("price_yearly", { precision: 10, scale: 2 }),
    priceOriginalMonthly: decimal("price_original_monthly", { precision: 10, scale: 2 }),
    priceOriginalYearly: decimal("price_original_yearly", { precision: 10, scale: 2 }),
    features: json("features"),
    stars: int("stars"),
    order: int("order").default(0),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("landing_items_section_key_foreign").on(t.sectionKey),
    foreignKey({
      columns: [t.sectionKey],
      foreignColumns: [landingSections.key],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Marketing leads (demo bookings)
// ─────────────────────────────────────────────────────────────────────────────

export const leads = mysqlTable("leads", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  email: varchar("email", { length: 255 }).notNull(),
  phone: varchar("phone", { length: 20 }),
  clinic: varchar("clinic", { length: 255 }),
  message: text("message").notNull(),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

// Business registration requests (public "Register My Business" form).
// Self-serve applications from business owners who did not come through the
// Super Admin onboarding — a Super Admin reviews the queue and approves the
// request, which mints the real business + owner (createBusinessOwner). The
// open internet can never mint an owner account directly (the same boundary
// the Super Admin-only onboarding enforces).
export const businessRegistrations = mysqlTable("business_registrations", {
  id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  ownerName: varchar("owner_name", { length: 100 }).notNull(),
  ownerEmail: varchar("owner_email", { length: 255 }).notNull(),
  ownerPhone: varchar("owner_phone", { length: 20 }),
  businessName: varchar("business_name", { length: 255 }).notNull(),
  clinicName: varchar("clinic_name", { length: 255 }).notNull(),
  clinicAddress: varchar("clinic_address", { length: 500 }).notNull(),
  clinicPhone: varchar("clinic_phone", { length: 20 }).notNull(),
  doctorsCount: int("doctors_count"),
  /** "Is also a Doctor" (owner audit §3.2): the applicant also practices at
      their own clinic — approval creates a bookable owner-doctor. */
  ownerIsDoctor: boolean("owner_is_doctor").default(false).notNull(),
  ownerSpecialization: varchar("owner_specialization", { length: 255 }),
  ownerQualification: varchar("owner_qualification", { length: 255 }),
  message: text("message"),
  status: mysqlEnum("status", ["pending", "approved", "rejected"])
    .default("pending")
    .notNull(),
  reviewedAt: timestamp("reviewed_at"),
  createdAt: timestamp("created_at"),
  updatedAt: timestamp("updated_at", { fsp: 3 }),
});

// ─────────────────────────────────────────────────────────────────────────────
// SOS Emergency Dispatch (Uber-style: patient SOS → nearby on-duty doctors
// → first-accept-wins dispatch → case record)
// ─────────────────────────────────────────────────────────────────────────────

/** Patient's emergency request (pending → accepted → completed | cancelled | expired). */
export const sosRequests = mysqlTable(
  "sos_requests",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    status: mysqlEnum("status", ["pending", "accepted", "completed", "cancelled", "expired"])
      .default("pending")
      .notNull(),
    // DECIMAL(10,7) since migration 0025 — closer-doctor discovery is the hot
    // emergency query, and a numeric column lets it range-scan. Drizzle returns
    // decimal as a string to avoid float precision loss, which is what the
    // query layer already coerced by hand; `toNumberOrNull` at the API edge
    // turns it into the number the clients' schemas declare.
    latitude: decimal("latitude", { precision: 10, scale: 7 }).notNull(),
    longitude: decimal("longitude", { precision: 10, scale: 7 }).notNull(),
    radiusKm: int("radius_km").default(10),
    /** Reverse-geocoded short area address (Ola Maps, best-effort at trigger
     *  time, migration 0055) — the doctor's pre-accept "where is this". */
    areaAddress: varchar("area_address", { length: 255 }),
    complaint: varchar("complaint", { length: 500 }),
    patientNotes: text("patient_notes"),
    acceptedBy: bigint("accepted_by", { mode: "number" }),
    acceptedAt: timestamp("accepted_at"),
    cancelledAt: timestamp("cancelled_at"),
    /**
     * Radius-escalation bookkeeping (audit P5 — the Uber re-dispatch loop).
     *
     * Round 0 is the patient's own submitted radius. Each later round widens
     * the search by `SOS_ESCALATION_FACTOR` after `SOS_OFFER_TTL_MIN` with no
     * accept, so a patient in a thin-supply area gets a WIDER search inside
     * the wait they were already going to have, instead of staring at a fixed
     * offer set until the request TTL ends. Default 0 = pre-P5 behaviour, so
     * an un-migrated row is correct by construction.
     */
    escalationRound: int("escalation_round").default(0).notNull(),
    /** When the current round's offer set started — the offer-TTL clock. */
    lastEscalatedAt: timestamp("last_escalated_at"),
    /**
     * Invariant B (spec audit 2026-12, migration 0030): the platform the SOS
     * was triggered from. Only 'ios' | 'android' are legal (DB CHECK) — the
     * emergency feature is mobile-app-only. NULL = legacy row written before
     * the column existed; new writes always set it from the verified client
     * platform (X-Client-Platform header, Capacitor bridge).
     */
    sourcePlatform: mysqlEnum("source_platform", ["ios", "android"]),
    /**
     * Device attestation (spec audit 2026-12, migration 0031): the
     * `X-Device-ID` header the native shells send. The join key for
     * single-active-device binding and emergency forensics. NULL = legacy
     * row or a trigger from a shell that does not yet send the header;
     * strict mode (SOS_REQUIRE_NATIVE_PLATFORM=1) rejects those.
     */
    sourceDeviceId: varchar("source_device_id", { length: 128 }),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("sos_requests_status_index").on(t.status),
    index("sos_requests_patient_id_index").on(t.patientId),
    foreignKey({ columns: [t.patientId], foreignColumns: [users.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.acceptedBy], foreignColumns: [users.id] }).onDelete("set null"),
  ]
);

/** Per-doctor offer to accept a request (race-condition handling). */
export const sosOffers = mysqlTable(
  "sos_offers",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    sosRequestId: bigint("sos_request_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    clinicId: bigint("clinic_id", { mode: "number" }),
    distanceKm: decimal("distance_km", { precision: 8, scale: 2 }),
    status: mysqlEnum("status", ["broadcast", "accepted", "declined", "expired"])
      .default("broadcast")
      .notNull(),
    respondedAt: timestamp("responded_at"),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [
    uniqueIndex("sos_offers_request_doctor_unique").on(t.sosRequestId, t.doctorId),
    index("sos_offers_doctor_id_index").on(t.doctorId),
    index("sos_offers_status_index").on(t.status),
    foreignKey({ columns: [t.sosRequestId], foreignColumns: [sosRequests.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.doctorId], foreignColumns: [users.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.clinicId], foreignColumns: [doctorClinics.id] }).onDelete("set null"),
  ]
);

/** Post-accept emergency case record. */
/**
 * Owner-editable SOS pricing (migration 0034, spec Flow 5). One row per
 * business; a business with no row bills at the env defaults in
 * `lib/config.ts` SOS_FARE. The completion billing path resolves the
 * accepting doctor's clinic → business → this row. Surge is a manual
 * owner-controlled multiplier (1.00 = off).
 */
export const sosSettings = mysqlTable(
  "sos_settings",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    businessId: bigint("business_id", { mode: "number" }).notNull(),
    baseFare: decimal("base_fare", { precision: 10, scale: 2 }).default("100.00").notNull(),
    perKm: decimal("per_km", { precision: 10, scale: 2 }).default("25.00").notNull(),
    minFare: decimal("min_fare", { precision: 10, scale: 2 }).default("100.00").notNull(),
    surgeMultiplier: decimal("surge_multiplier", { precision: 4, scale: 2 }).default("1.00").notNull(),
    surgeActive: boolean("surge_active").default(false).notNull(),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("sos_settings_business_unique").on(t.businessId),
    foreignKey({
      columns: [t.businessId],
      foreignColumns: [businesses.id],
    }).onDelete("cascade"),
  ]
);

export const sosCases = mysqlTable(
  "sos_cases",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    sosRequestId: bigint("sos_request_id", { mode: "number" }).notNull(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    clinicId: bigint("clinic_id", { mode: "number" }),
    acceptedAt: timestamp("accepted_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    patientSymptoms: text("patient_symptoms"),
    notes: text("notes"),
    // Live doctor location (updated during the trip for real-time tracking).
    doctorLatitude: decimal("doctor_latitude", { precision: 10, scale: 7 }),
    doctorLongitude: decimal("doctor_longitude", { precision: 10, scale: 7 }),
    doctorLastSeenAt: timestamp("doctor_last_seen_at"),
    status: mysqlEnum("status", ["open", "completed", "cancelled"]).default("open").notNull(),
    // ── SOS parity (Uber/Ola/Rapido) — see drizzle/0018_sos_parity.sql ──
    /** Live ETA in minutes, refreshed as the doctor moves. */
    etaMinutes: int("eta_minutes"),
    /** Patient↔doctor straight-line distance, the fare basis. */
    distanceKm: decimal("distance_km", { precision: 8, scale: 2 }),
    /** Set when the doctor marks arrival. */
    arrivedAt: timestamp("arrived_at"),
    /** sha256 of the 6-digit code the patient must read out. Never the plaintext. */
    patientOtp: varchar("patient_otp", { length: 64 }),
    /** Encrypted-at-rest plaintext of the same code (migration 0053) — the
     *  patient status route serves it to the request owner so the patient can
     *  read it out at the door. Never exposed through the generic CRUD layer. */
    patientOtpEncrypted: varchar("patient_otp_encrypted", { length: 255 }),
    otpVerifiedAt: timestamp("otp_verified_at"),
    /** The bill generated on completion (earnings ledger). */
    billingId: bigint("billing_id", { mode: "number" }),
    /** Patient's post-visit rating (1-5) and optional note. */
    rating: tinyint("rating"),
    ratingNote: varchar("rating_note", { length: 500 }),
    /**
     * Masked voice bridge (migration 0035, remediation S6): the last Exotel
     * call sid bridging patient↔doctor, when it was placed, and how many.
     * The count doubles as the per-case rate cap. Raw numbers are never
     * stored here — they live only in the users table and Exotel's own logs.
     */
    maskedCallSid: varchar("masked_call_sid", { length: 64 }),
    maskedCallAt: timestamp("masked_call_at"),
    maskedCallCount: int("masked_call_count").default(0).notNull(),
    /**
     * Emergency EMR document (migration 0038, Flow 4.4/6.3): vitals,
     * administered medications, quick e-Rx and the hospital-transfer flag,
     * written by the accepting doctor. Single-writer JSON — upserted per
     * case, also the replay target of the mobile offline queue.
     */
    emrData: json("emr_data"),
    emrRecordedAt: timestamp("emr_recorded_at"),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("sos_cases_doctor_id_index").on(t.doctorId),
    index("sos_cases_patient_id_index").on(t.patientId),
    index("sos_cases_arrived_index").on(t.arrivedAt),
    foreignKey({ columns: [t.sosRequestId], foreignColumns: [sosRequests.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.patientId], foreignColumns: [users.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.doctorId], foreignColumns: [users.id] }).onDelete("cascade"),
    foreignKey({ columns: [t.clinicId], foreignColumns: [doctorClinics.id] }).onDelete("set null"),
    foreignKey({ columns: [t.billingId], foreignColumns: [billings.id] }).onDelete("set null"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Businesses (multi-tier hierarchy: super-admin → business owner (admin) →
// clinic managers → team (doctors/receptionists) → patients)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * A business owned by an `admin`-role user. It groups the owner's clinics
 * (via `businessClinics`) so owners/managers can see cross-clinic views
 * while day-to-day data stays doctor-scoped (appointments, billings, …).
 */
export const businesses = mysqlTable(
  "businesses",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    ownerId: bigint("owner_id", { mode: "number" }).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    slug: varchar("slug", { length: 255 }).notNull(),
    email: varchar("email", { length: 255 }),
    phone: varchar("phone", { length: 255 }),
    address: text("address"),
    logo: varchar("logo", { length: 255 }),
    isActive: boolean("is_active").default(true),
    /**
     * Owner's share of the net on every paid bill, % (migration 0032).
     * Snapshotted onto each ledger_transactions row at split time so rate
     * changes never rewrite history. Solo practices (owner == doctor) split
     * with themselves — bookkeeping, not a cash movement.
     */
    commissionPercent: decimal("commission_percent", { precision: 5, scale: 2 }).default("20.00").notNull(),
    /** Seller GSTIN for GST invoices (migration 0033) — snapshotted onto bills. */
    gstin: varchar("gstin", { length: 15 }),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("businesses_slug_unique").on(t.slug),
    index("businesses_owner_id_index").on(t.ownerId),
    foreignKey({
      columns: [t.ownerId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

/**
 * Links a business to the clinics (doctor_clinics rows) it operates.
 * A clinic belongs to exactly one business — hence the unique clinic_id.
 */
export const businessClinics = mysqlTable(
  "business_clinics",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    businessId: bigint("business_id", { mode: "number" }).notNull(),
    clinicId: bigint("clinic_id", { mode: "number" }).notNull(),
    isPrimary: boolean("is_primary").default(false),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("business_clinics_clinic_unique").on(t.clinicId),
    index("business_clinics_business_id_index").on(t.businessId),
    foreignKey({
      columns: [t.businessId],
      foreignColumns: [businesses.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.clinicId],
      foreignColumns: [doctorClinics.id],
    }).onDelete("cascade"),
  ]
);

/**
 * Clinic-manager assignments: a `manager`-role user operating one clinic of
 * a business. Managers see only the clinics they're assigned to; owners see
 * everything of the businesses they own.
 */
export const clinicManagers = mysqlTable(
  "clinic_managers",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    businessId: bigint("business_id", { mode: "number" }).notNull(),
    clinicId: bigint("clinic_id", { mode: "number" }).notNull(),
    userId: bigint("user_id", { mode: "number" }).notNull(),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("clinic_managers_clinic_user_unique").on(t.clinicId, t.userId),
    index("clinic_managers_user_id_index").on(t.userId),
    index("clinic_managers_business_id_index").on(t.businessId),
    foreignKey({
      columns: [t.businessId],
      foreignColumns: [businesses.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.clinicId],
      foreignColumns: [doctorClinics.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

/**
 * Receptionist per-clinic assignment (role model G4): which clinics a
 * receptionist operates. A receptionist stays anchored to their practice
 * -owner doctor for record anchoring, but the clinic list here decides what
 * they can see — mirroring clinic_managers for the manager tier.
 */
export const receptionistClinics = mysqlTable(
  "receptionist_clinics",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    receptionistId: bigint("receptionist_id", { mode: "number" }).notNull(),
    clinicId: bigint("clinic_id", { mode: "number" }).notNull(),
    isActive: boolean("is_active").default(true),
    createdAt: timestamp("created_at"),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    uniqueIndex("receptionist_clinics_pair_unique").on(t.receptionistId, t.clinicId),
    index("receptionist_clinics_clinic_idx").on(t.clinicId),
    foreignKey({
      columns: [t.receptionistId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.clinicId],
      foreignColumns: [doctorClinics.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Prescription refill requests (patient-initiated, doctor-fulfilled)
// ─────────────────────────────────────────────────────────────────────────────

export const prescriptionRefillRequests = mysqlTable(
  "prescription_refill_requests",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    consultationId: bigint("consultation_id", { mode: "number" }).notNull(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    medicationName: varchar("medication_name", { length: 255 }),
    quantity: int("quantity").default(1),
    note: text("note"),
    status: mysqlEnum("status", ["pending", "approved", "rejected", "fulfilled"])
      .default("pending")
      .notNull(),
    resolvedAt: timestamp("resolved_at"),
    resolvedBy: bigint("resolved_by", { mode: "number" }),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
    updatedAt: timestamp("updated_at", { fsp: 3 }),
  },
  (t) => [
    index("prr_consultation_id_index").on(t.consultationId),
    index("prr_patient_id_index").on(t.patientId),
    index("prr_doctor_id_index").on(t.doctorId),
    index("prr_status_index").on(t.status),
    foreignKey({
      columns: [t.consultationId],
      foreignColumns: [consultations.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Billing line items (invoice detail)
// ─────────────────────────────────────────────────────────────────────────────

export const billingLineItems = mysqlTable(
  "billing_line_items",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    billingId: bigint("billing_id", { mode: "number" }).notNull(),
    description: varchar("description", { length: 255 }).notNull(),
    code: varchar("code", { length: 50 }),
    quantity: int("quantity").default(1).notNull(),
    unitPrice: decimal("unit_price", { precision: 12, scale: 2 }).notNull(),
    amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [
    index("bli_billing_id_index").on(t.billingId),
    foreignKey({
      columns: [t.billingId],
      foreignColumns: [billings.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Patient portal messages (secure messaging thread)
// ─────────────────────────────────────────────────────────────────────────────

export const patientMessages = mysqlTable(
  "patient_messages",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    senderRole: mysqlEnum("sender_role", ["patient", "doctor", "staff"]).notNull(),
    senderId: bigint("sender_id", { mode: "number" }).notNull(),
    subject: varchar("subject", { length: 255 }),
    body: text("body").notNull(),
    readAt: timestamp("read_at"),
    createdAt: timestamp("created_at").default(sql`CURRENT_TIMESTAMP`).notNull(),
  },
  (t) => [
    index("pm_patient_doctor_index").on(t.patientId, t.doctorId),
    index("pm_created_at_index").on(t.createdAt),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.senderId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Clinical Entities & Patient Records (Phases 12, 13, 36, 37)
// ─────────────────────────────────────────────────────────────────────────────

export const patientInsurancePolicies = mysqlTable(
  "patient_insurance_policies",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    providerName: varchar("provider_name", { length: 255 }).notNull(),
    policyNumber: varchar("policy_number", { length: 255 }).notNull(),
    tpaName: varchar("tpa_name", { length: 255 }),
    policyType: varchar("policy_type", { length: 100 }).default("Family Floater"),
    sumInsured: decimal("sum_insured", { precision: 12, scale: 2 }).notNull().default("500000.00"),
    remainingCover: decimal("remaining_cover", { precision: 12, scale: 2 }).notNull().default("500000.00"),
    validTill: varchar("valid_till", { length: 50 }).notNull(),
    status: varchar("status", { length: 50 }).notNull().default("active"),
    policyHolderName: varchar("policy_holder_name", { length: 255 }).notNull(),
    membersCovered: json("members_covered").$type<string[]>(),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at", { fsp: 3 }).defaultNow(),
  },
  (t) => [
    index("pip_patient_id_idx").on(t.patientId),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const patientInsuranceClaims = mysqlTable(
  "patient_insurance_claims",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    policyId: varchar("policy_id", { length: 100 }).notNull(),
    claimNumber: varchar("claim_number", { length: 100 }).notNull(),
    providerName: varchar("provider_name", { length: 255 }).notNull(),
    treatmentName: varchar("treatment_name", { length: 255 }).notNull(),
    hospitalOrClinic: varchar("hospital_or_clinic", { length: 255 }).notNull(),
    requestedAmount: decimal("requested_amount", { precision: 12, scale: 2 }).notNull(),
    approvedAmount: decimal("approved_amount", { precision: 12, scale: 2 }),
    status: varchar("status", { length: 50 }).notNull().default("submitted"),
    submissionDate: varchar("submission_date", { length: 50 }).notNull(),
    lastUpdated: varchar("last_updated", { length: 50 }).notNull(),
    remarks: text("remarks"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at", { fsp: 3 }).defaultNow(),
  },
  (t) => [
    index("pic_patient_id_idx").on(t.patientId),
    uniqueIndex("pic_claim_number_unique").on(t.claimNumber),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const patientVitals = mysqlTable(
  "patient_vitals",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    appointmentId: bigint("appointment_id", { mode: "number" }),
    systolicBp: int("systolic_bp"),
    diastolicBp: int("diastolic_bp"),
    heartRate: int("heart_rate"),
    spo2: int("spo2"),
    temperature: decimal("temperature", { precision: 4, scale: 1 }),
    bloodGlucose: decimal("blood_glucose", { precision: 6, scale: 1 }),
    glucoseContext: varchar("glucose_context", { length: 50 }), // fasting | post_prandial | random
    weight: decimal("weight", { precision: 5, scale: 2 }),
    height: decimal("height", { precision: 5, scale: 2 }),
    recordedAt: timestamp("recorded_at").defaultNow(),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at", { fsp: 3 }).defaultNow(),
  },
  (t) => [
    index("pv_patient_id_idx").on(t.patientId),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.appointmentId],
      foreignColumns: [appointments.id],
    }).onDelete("set null"),
  ]
);

export const patientFamilyMembers = mysqlTable(
  "patient_family_members",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    patientId: bigint("patient_id", { mode: "number" }).notNull(),
    fullName: varchar("full_name", { length: 255 }).notNull(),
    relationship: varchar("relationship", { length: 100 }).notNull(),
    dob: varchar("dob", { length: 50 }),
    age: int("age"),
    gender: varchar("gender", { length: 50 }),
    bloodGroup: varchar("blood_group", { length: 10 }),
    allergies: text("allergies"),
    chronicConditions: text("chronic_conditions"),
    emergencyContact: boolean("emergency_contact").default(false),
    phone: varchar("phone", { length: 50 }),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at", { fsp: 3 }).defaultNow(),
  },
  (t) => [
    index("pfm_patient_id_idx").on(t.patientId),
    foreignKey({
      columns: [t.patientId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ]
);

export const medicalCertificates = mysqlTable(
  "medical_certificates",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    certificateNumber: varchar("certificate_number", { length: 100 }).notNull(),
    verificationCode: varchar("verification_code", { length: 100 }).notNull(),
    doctorId: bigint("doctor_id", { mode: "number" }).notNull(),
    appointmentId: bigint("appointment_id", { mode: "number" }),
    patientName: varchar("patient_name", { length: 255 }).notNull(),
    patientAge: int("patient_age"),
    patientGender: varchar("patient_gender", { length: 50 }),
    certificateType: varchar("certificate_type", { length: 50 }).notNull().default("sick_leave"),
    diagnosis: text("diagnosis").notNull(),
    restFromDate: varchar("rest_from_date", { length: 50 }),
    restToDate: varchar("rest_to_date", { length: 50 }),
    fitToResumeDate: varchar("fit_to_resume_date", { length: 50 }),
    doctorRemarks: text("doctor_remarks"),
    doctorName: varchar("doctor_name", { length: 255 }).notNull(),
    doctorRegistrationNumber: varchar("doctor_registration_number", { length: 100 }).notNull(),
    clinicName: varchar("clinic_name", { length: 255 }).notNull(),
    status: varchar("status", { length: 50 }).notNull().default("issued"),
    issuedDate: varchar("issued_date", { length: 50 }).notNull(),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at", { fsp: 3 }).defaultNow(),
  },
  (t) => [
    index("mc_doctor_id_idx").on(t.doctorId),
    uniqueIndex("mc_cert_number_unique").on(t.certificateNumber),
    uniqueIndex("mc_verification_code_unique").on(t.verificationCode),
    foreignKey({
      columns: [t.doctorId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.appointmentId],
      foreignColumns: [appointments.id],
    }).onDelete("set null"),
  ]
);

export const clinicAssets = mysqlTable(
  "clinic_assets",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    clinicId: bigint("clinic_id", { mode: "number" }),
    name: varchar("name", { length: 255 }).notNull(),
    category: varchar("category", { length: 100 }).notNull().default("diagnostic"),
    model: varchar("model", { length: 150 }),
    serialNumber: varchar("serial_number", { length: 150 }).notNull(),
    department: varchar("department", { length: 150 }),
    vendorName: varchar("vendor_name", { length: 255 }),
    purchaseDate: varchar("purchase_date", { length: 50 }),
    amcContractNumber: varchar("amc_contract_number", { length: 100 }),
    amcVendor: varchar("amc_vendor", { length: 255 }),
    amcExpiryDate: varchar("amc_expiry_date", { length: 50 }),
    calibrationFrequencyMonths: int("calibration_frequency_months").default(12),
    lastCalibrationDate: varchar("last_calibration_date", { length: 50 }),
    nextCalibrationDate: varchar("next_calibration_date", { length: 50 }),
    status: varchar("status", { length: 50 }).notNull().default("operational"),
    location: varchar("location", { length: 255 }),
    notes: text("notes"),
    createdAt: timestamp("created_at").defaultNow(),
    updatedAt: timestamp("updated_at", { fsp: 3 }).defaultNow(),
  },
  (t) => [
    index("ca_clinic_id_idx").on(t.clinicId),
    uniqueIndex("ca_serial_number_unique").on(t.serialNumber),
  ]
);

export const assetMaintenanceLogs = mysqlTable(
  "asset_maintenance_logs",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    assetId: bigint("asset_id", { mode: "number" }).notNull(),
    serviceType: varchar("service_type", { length: 100 }).notNull().default("calibration"),
    serviceDate: varchar("service_date", { length: 50 }).notNull(),
    performedBy: varchar("performed_by", { length: 255 }),
    vendorName: varchar("vendor_name", { length: 255 }),
    cost: int("cost").default(0),
    notes: text("notes"),
    calibrationPassed: boolean("calibration_passed").default(true),
    nextScheduledDate: varchar("next_scheduled_date", { length: 50 }),
    certificateUrl: text("certificate_url"),
    status: varchar("status", { length: 50 }).notNull().default("completed"),
    createdAt: timestamp("created_at").defaultNow(),
  },
  (t) => [
    index("aml_asset_id_idx").on(t.assetId),
    foreignKey({
      columns: [t.assetId],
      foreignColumns: [clinicAssets.id],
    }).onDelete("cascade"),
  ]
);

// ─────────────────────────────────────────────────────────────────────────────
// Exports
// ─────────────────────────────────────────────────────────────────────────────

export const schema = mysqlSchema("skoracare");

export type ClinicDoctor = typeof clinicDoctors.$inferSelect;

export type User = typeof users.$inferSelect;
export type NewUser = typeof users.$inferInsert;
export type Appointment = typeof appointments.$inferSelect;
export type NewAppointment = typeof appointments.$inferInsert;
export type Consultation = typeof consultations.$inferSelect;
export type NewConsultation = typeof consultations.$inferInsert;
export type LandingSection = typeof landingSections.$inferSelect;
export type LandingItem = typeof landingItems.$inferSelect;
export type SosRequest = typeof sosRequests.$inferSelect;
export type NewSosRequest = typeof sosRequests.$inferInsert;
export type SosOffer = typeof sosOffers.$inferSelect;
export type NewSosOffer = typeof sosOffers.$inferInsert;
export type SosCase = typeof sosCases.$inferSelect;
export type NewSosCase = typeof sosCases.$inferInsert;
export type Business = typeof businesses.$inferSelect;
export type NewBusiness = typeof businesses.$inferInsert;
export type BusinessClinic = typeof businessClinics.$inferSelect;
export type NewBusinessClinic = typeof businessClinics.$inferInsert;
export type ClinicManager = typeof clinicManagers.$inferSelect;
export type NewClinicManager = typeof clinicManagers.$inferInsert;
export type PatientInsurancePolicy = typeof patientInsurancePolicies.$inferSelect;
export type NewPatientInsurancePolicy = typeof patientInsurancePolicies.$inferInsert;
export type PatientInsuranceClaim = typeof patientInsuranceClaims.$inferSelect;
export type NewPatientInsuranceClaim = typeof patientInsuranceClaims.$inferInsert;
export type PatientVital = typeof patientVitals.$inferSelect;
export type NewPatientVital = typeof patientVitals.$inferInsert;
export type PatientFamilyMember = typeof patientFamilyMembers.$inferSelect;
export type NewPatientFamilyMember = typeof patientFamilyMembers.$inferInsert;
export type MedicalCertificateRow = typeof medicalCertificates.$inferSelect;
export type NewMedicalCertificateRow = typeof medicalCertificates.$inferInsert;
export type ClinicAssetRow = typeof clinicAssets.$inferSelect;
export type NewClinicAssetRow = typeof clinicAssets.$inferInsert;
export type AssetMaintenanceLogRow = typeof assetMaintenanceLogs.$inferSelect;
export type NewAssetMaintenanceLogRow = typeof assetMaintenanceLogs.$inferInsert;

export const idempotencyKeys = mysqlTable(
  "idempotency_keys",
  {
    id: bigint("id", { mode: "number" }).autoincrement().primaryKey(),
    actorId: bigint("actor_id", { mode: "number" }).notNull(),
    endpoint: varchar("endpoint", { length: 191 }).notNull(),
    idempotencyKey: varchar("idempotency_key", { length: 191 }).notNull(),
    /** SHA-256 of the request body — the payload-mismatch detector. */
    requestHash: varchar("request_hash", { length: 64 }).notNull(),
    /** 0 = in-flight; otherwise the stored response's HTTP status. */
    status: int("status").notNull().default(0),
    responseCode: varchar("response_code", { length: 64 }),
    responseBody: json("response_body"),
    createdAt: datetime("created_at", { fsp: 3 })
      .notNull()
      .default(sql`CURRENT_TIMESTAMP(3)`),
    expiresAt: datetime("expires_at", { fsp: 3 }).notNull(),
  },
  (t) => [
    uniqueIndex("idempotency_keys_actor_endpoint_key_unique").on(
      t.actorId,
      t.endpoint,
      t.idempotencyKey
    ),
    index("idempotency_keys_expires_at_idx").on(t.expiresAt),
  ]
);

export type IdempotencyKeyRow = typeof idempotencyKeys.$inferSelect;
export type NewIdempotencyKeyRow = typeof idempotencyKeys.$inferInsert;
