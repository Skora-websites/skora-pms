"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { randomBytes } from "node:crypto";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  businessClinics,
  businessRegistrations,
  businesses,
  clinicDoctors,
  doctorClinics,
  modelHasPermissions,
  modelHasRoles,
  permissions,
  roles,
  users,
} from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth/user";
import { DEFAULT_DOCTOR_MODULE_PERMS } from "@/lib/auth/server-permissions";
import { hashPassword } from "@/lib/auth/password";
import { requireRole } from "@/lib/auth/guard";
import { audit } from "@/lib/security/audit-log";
import { sendMail } from "@/lib/mail/send";
import { slugify } from "@/lib/utils";

export type BusinessActionResult = { error: string | null };

const USER_MODEL = "App\\Models\\User";

async function requireSuperAdmin() {
  return requireRole(["super_admin"]);
}

/** Toggle a business's active state. Inactive businesses hide their owner's /admin views (getBusinessScope filters isActive). */
export async function toggleBusinessStatus(
  businessId: number
): Promise<BusinessActionResult> {
  const admin = await requireSuperAdmin();
  if (!Number.isInteger(businessId)) return { error: "Invalid business ID." };

  const [existing] = await db
    .select({ id: businesses.id, isActive: businesses.isActive })
    .from(businesses)
    .where(eq(businesses.id, businessId))
    .limit(1);
  if (!existing) return { error: "Business not found." };

  const next = !(existing.isActive ?? true);
  await db
    .update(businesses)
    .set({ isActive: next, updatedAt: new Date() })
    .where(eq(businesses.id, businessId));

  audit.settingsUpdated(admin.id, {
    action: "business_status_toggled",
    businessId,
    isActive: next,
  });

  revalidatePath("/super-admin/businesses");
  return { error: null };
}

/** Deactivate the owner account of a business (delegates to status toggle semantics). */
export async function toggleBusinessOwnerStatus(
  ownerId: number
): Promise<BusinessActionResult> {
  const admin = await requireSuperAdmin();
  if (!Number.isInteger(ownerId)) return { error: "Invalid owner ID." };

  const [owner] = await db
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(eq(users.id, ownerId))
    .limit(1);
  if (!owner) return { error: "Owner not found." };
  if (owner.role === "super_admin") {
    return { error: "You cannot change the status of a super admin." };
  }

  const nextStatus = owner.status === "active" ? "inactive" : "active";
  await db
    .update(users)
    .set({ status: nextStatus, updatedAt: new Date() })
    .where(eq(users.id, ownerId));

  audit.roleChanged(admin.id, {
    action: "business_owner_status_toggled",
    ownerId,
    status: nextStatus,
  });

  revalidatePath("/super-admin/businesses");
  return { error: null };
}

/**
 * Onboard a business and its owner in one step.
 *
 * The `admin` tier had no creation surface anywhere in the app: `signupAction`
 * accepts only `patient` and `doctor`, and `/admin/managers` only assigns
 * managers that already exist — so a business owner could only be produced by
 * editing the database directly. This is the missing top of the hierarchy
 * (super_admin → admin → manager → team → patient), kept behind the super-admin
 * guard rather than public signup so the open internet cannot mint accounts
 * that own a business.
 *
 * Everything lands in ONE transaction: a user without a business (or a business
 * without a clinic) is an owner who cannot use their dashboard.
 */
export async function createBusinessOwner(
  _prev: BusinessActionResult,
  formData: FormData
): Promise<BusinessActionResult> {
  const admin = await requireSuperAdmin();

  const ownerName = String(formData.get("owner_name") ?? "").trim();
  const ownerEmail = String(formData.get("owner_email") ?? "").trim().toLowerCase();
  const ownerPhone = String(formData.get("owner_phone") ?? "").trim() || null;
  const password = String(formData.get("password") ?? "");
  const businessName = String(formData.get("business_name") ?? "").trim();
  const clinicName = String(formData.get("clinic_name") ?? "").trim();
  const clinicAddress = String(formData.get("clinic_address") ?? "").trim();
  const clinicPhone = String(formData.get("clinic_phone") ?? "").trim();
  // Owner audit §3.2: "Is also a Doctor" — the owner also practices at their
  // own clinic. The flag is persisted (users.is_also_doctor), grants the
  // system Doctor role + clinical-core permissions, and is respected by the
  // doctor dropdowns/rosters (listScopeDoctors, getPracticeDoctors) and the
  // super-admin businesses list badge.
  const ownerIsDoctor = String(formData.get("owner_is_doctor") ?? "") === "on";
  const ownerSpecialization = String(formData.get("owner_specialization") ?? "").trim() || null;
  const ownerQualification = String(formData.get("owner_qualification") ?? "").trim() || null;

  if (!ownerName) return { error: "Owner name is required." };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ownerEmail)) {
    return { error: "A valid owner email is required." };
  }
  if (password.length < 8) return { error: "Password must be at least 8 characters." };
  if (!businessName) return { error: "Business name is required." };
  if (!clinicName) return { error: "Clinic name is required." };
  if (!clinicAddress) return { error: "Clinic address is required." };
  if (!clinicPhone) return { error: "Clinic phone is required." };

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, ownerEmail))
    .limit(1);
  if (existing) return { error: "A user with this email already exists." };

  const now = new Date();
  // `businesses.slug` is unique; derive it from the name plus a short suffix so
  // two similarly-named businesses cannot collide.
  const slug = `${slugify(businessName, { maxLength: 40, fallback: "business" })}-${Math.random().toString(36).slice(2, 8)}`;

  const result = await db.transaction(async (tx) => {
    const [owner] = await tx
      .insert(users)
      .values({
        name: ownerName,
        email: ownerEmail,
        phone: ownerPhone,
        password: await hashPassword(password),
        role: "admin",
        status: "active",
        ...(ownerIsDoctor
          ? {
              isAlsoDoctor: true,
              salutation: "Dr.",
              specialization: ownerSpecialization,
              qualification: ownerQualification,
            }
          : {}),
        emailVerifiedAt: now,
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();
    const ownerId = Number(owner.id);

    // Owner-doctor: attach the system Doctor role + the clinical-core module
    // permissions in the SAME transaction (signup parity) — without them the
    // owner's permission set carries no clinical grants at all.
    if (ownerIsDoctor) {
      const [systemRole] = await tx
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.name, "Doctor"), isNull(roles.doctorId)));
      if (systemRole) {
        await tx
          .insert(modelHasRoles)
          .values({ roleId: systemRole.id, modelId: ownerId, modelType: USER_MODEL });
      }
      const permRows = await tx
        .select({ id: permissions.id })
        .from(permissions)
        .where(inArray(permissions.name, [...DEFAULT_DOCTOR_MODULE_PERMS]));
      if (permRows.length > 0) {
        await tx.insert(modelHasPermissions).values(
          permRows.map((p) => ({ permissionId: p.id, modelType: USER_MODEL, modelId: ownerId }))
        );
      }
    }

    const [business] = await tx
      .insert(businesses)
      .values({
        ownerId,
        name: businessName,
        slug,
        email: ownerEmail,
        phone: ownerPhone,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();
    const businessId = Number(business.id);

    const [clinic] = await tx
      .insert(doctorClinics)
      .values({
        doctorId: ownerId,
        clinicName,
        addressType: "manual",
        address: clinicAddress,
        phone: clinicPhone,
        isActive: true,
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();
    const clinicId = Number(clinic.id);

    await tx
      .insert(businessClinics)
      .values({ businessId, clinicId, isPrimary: true, createdAt: now, updatedAt: now });

    // The owner is a member of their own clinic: clinic-scoped reads and the
    // booking dropdown resolve through `clinic_doctors`.
    await tx
      .insert(clinicDoctors)
      .values({ clinicId, doctorId: ownerId, isActive: true });

    return { ownerId, businessId, clinicId };
  });

  audit.settingsUpdated(admin.id, {
    action: "business_owner_created",
    ownerId: result.ownerId,
    businessId: result.businessId,
    clinicId: result.clinicId,
    ownerEmail,
    ownerIsDoctor,
  });

  revalidatePath("/super-admin/businesses");
  return { error: null };
}

// ── Business registration queue (public "Register My Business" form) ────────

/**
 * Approve a public business-registration request (owner audit §4).
 *
 * Mints the business + owner through the SAME createBusinessOwner flow the
 * manual onboarding form uses, with a generated temporary password emailed to
 * the applicant (never displayed in the UI). The request row is marked
 * approved so it cannot be approved twice.
 */
export async function approveBusinessRegistration(
  registrationId: number
): Promise<BusinessActionResult> {
  const admin = await requireSuperAdmin();
  if (!Number.isInteger(registrationId)) return { error: "Invalid registration ID." };

  const [request] = await db
    .select()
    .from(businessRegistrations)
    .where(eq(businessRegistrations.id, registrationId))
    .limit(1);
  if (!request) return { error: "Registration request not found." };
  if (request.status !== "pending") return { error: "This request was already reviewed." };

  const [existing] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, request.ownerEmail))
    .limit(1);
  if (existing) {
    return { error: "A user with this email already exists — reject the request or ask the applicant for another address." };
  }

  // Temporary password: 3 base64url groups, comfortably above the 8-char floor.
  const tempPassword = randomBytes(12).toString("base64url");

  const formData = new FormData();
  formData.set("owner_name", request.ownerName);
  formData.set("owner_email", request.ownerEmail);
  formData.set("owner_phone", request.ownerPhone ?? "");
  formData.set("password", tempPassword);
  formData.set("business_name", request.businessName);
  formData.set("clinic_name", request.clinicName);
  formData.set("clinic_address", request.clinicAddress);
  formData.set("clinic_phone", request.clinicPhone);
  // Owner audit §3.2: a registration that declared "Is also a Doctor" is
  // approved into a bookable owner-doctor (users.is_also_doctor + Doctor
  // role + clinical-core permissions), not a plain admin account.
  if (request.ownerIsDoctor) {
    formData.set("owner_is_doctor", "on");
    if (request.ownerSpecialization) formData.set("owner_specialization", request.ownerSpecialization);
    if (request.ownerQualification) formData.set("owner_qualification", request.ownerQualification);
  }

  const result = await createBusinessOwner({ error: null }, formData);
  if (result.error) return result;

  const now = new Date();
  await db
    .update(businessRegistrations)
    .set({ status: "approved", reviewedAt: now, updatedAt: now })
    .where(eq(businessRegistrations.id, registrationId));

  audit.settingsUpdated(admin.id, {
    action: "business_registration_approved",
    registrationId,
    businessName: request.businessName,
  });

  // Credentials email — best-effort; the applicant can always use
  // forgot-password if the inbox never receives it.
  void sendMail({
    to: request.ownerEmail,
    subject: "Your SkoraCare business is ready",
    text:
      `Hi ${request.ownerName},\n\n` +
      `Your business "${request.businessName}" is approved and your SkoraCare ` +
      `dashboard is live.\n\n` +
      `Sign in at https://skoracares.com/login\n` +
      `Email: ${request.ownerEmail}\n` +
      `Temporary password: ${tempPassword}\n\n` +
      `Please change this password after your first sign-in.\n\n— SkoraCare`,
  }).catch(() => undefined);

  revalidatePath("/super-admin/businesses");
  return { error: null };
}

/** Reject a public business-registration request (owner audit §4). */
export async function rejectBusinessRegistration(
  registrationId: number
): Promise<BusinessActionResult> {
  const admin = await requireSuperAdmin();
  if (!Number.isInteger(registrationId)) return { error: "Invalid registration ID." };

  const [request] = await db
    .select({ id: businessRegistrations.id, status: businessRegistrations.status, ownerEmail: businessRegistrations.ownerEmail })
    .from(businessRegistrations)
    .where(eq(businessRegistrations.id, registrationId))
    .limit(1);
  if (!request) return { error: "Registration request not found." };
  if (request.status !== "pending") return { error: "This request was already reviewed." };

  const now = new Date();
  await db
    .update(businessRegistrations)
    .set({ status: "rejected", reviewedAt: now, updatedAt: now })
    .where(eq(businessRegistrations.id, registrationId));

  audit.settingsUpdated(admin.id, {
    action: "business_registration_rejected",
    registrationId,
    ownerEmail: request.ownerEmail,
  });

  revalidatePath("/super-admin/businesses");
  return { error: null };
}
