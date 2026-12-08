"use server";

import { db } from "@/lib/db";
import { businessRegistrations } from "@/lib/db/schema";
import { authRateLimit } from "@/lib/security/rate-limit";
import { businessRegistrationSchema } from "@/lib/validation";
import { sendMail } from "@/lib/mail/send";
import { auditLog } from "@/lib/security/audit-log";

export type BusinessRegistrationState = { success: boolean; error: string | null };

/**
 * Public "Register My Business" submission (owner audit §4).
 *
 * For prospective business owners who were NOT onboarded through the Super
 * Admin. The submission is saved as a `pending` request that a Super Admin
 * reviews on /super-admin/businesses — the open internet can file a request,
 * but only a Super Admin mints the actual owner account (the same boundary
 * the Super Admin-only onboarding enforces).
 */
export async function submitBusinessRegistration(
  _prev: BusinessRegistrationState,
  formData: FormData
): Promise<BusinessRegistrationState> {
  const ownerName = String(formData.get("owner_name") ?? "").trim();
  const ownerEmail = String(formData.get("owner_email") ?? "").trim().toLowerCase();
  const ownerPhone = String(formData.get("owner_phone") ?? "").trim();
  const businessName = String(formData.get("business_name") ?? "").trim();
  const clinicName = String(formData.get("clinic_name") ?? "").trim();
  const clinicAddress = String(formData.get("clinic_address") ?? "").trim();
  const clinicPhone = String(formData.get("clinic_phone") ?? "").trim();
  const doctorsCountRaw = String(formData.get("doctors_count") ?? "").trim();
  // Owner audit §3.2: "Is also a Doctor" — the applicant also practices at
  // their own clinic; approval will mint a bookable owner-doctor account.
  const ownerIsDoctor = String(formData.get("owner_is_doctor") ?? "") === "on";
  const ownerSpecialization = String(formData.get("owner_specialization") ?? "").trim();
  const ownerQualification = String(formData.get("owner_qualification") ?? "").trim();
  const message = String(formData.get("message") ?? "").trim();

  const parsed = businessRegistrationSchema.safeParse({
    ownerName,
    ownerEmail,
    ownerPhone,
    businessName,
    clinicName,
    clinicAddress,
    clinicPhone,
    doctorsCount: doctorsCountRaw === "" ? undefined : doctorsCountRaw,
    ownerIsDoctor,
    ownerSpecialization: ownerSpecialization || undefined,
    ownerQualification: ownerQualification || undefined,
    message: message || undefined,
  });
  if (!parsed.success) {
    return { success: false, error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const data = parsed.data;

  const { allowed, retryAfterMs } = await authRateLimit.businessRegistration(data.ownerEmail);
  if (!allowed) {
    const minutes = Math.ceil(retryAfterMs / 60_000);
    return { success: false, error: `Too many requests. Try again in ${minutes} minute(s).` };
  }

  const now = new Date();
  try {
    const [registration] = await db
      .insert(businessRegistrations)
      .values({
        ownerName: data.ownerName,
        ownerEmail: data.ownerEmail,
        ownerPhone: data.ownerPhone,
        businessName: data.businessName,
        clinicName: data.clinicName,
        clinicAddress: data.clinicAddress,
        clinicPhone: data.clinicPhone,
        doctorsCount: data.doctorsCount ?? null,
        ownerIsDoctor: data.ownerIsDoctor ?? false,
        ownerSpecialization: data.ownerSpecialization ?? null,
        ownerQualification: data.ownerQualification ?? null,
        message: data.message ?? null,
        status: "pending",
        createdAt: now,
        updatedAt: now,
      })
      .$returningId();

    void auditLog({
      action: "business_registration_submitted",
      metadata: {
        registrationId: Number(registration.id),
        email: data.ownerEmail,
        businessName: data.businessName,
      },
    }).catch(() => undefined);

    // Confirmation to the applicant + heads-up to the sales inbox — failures
    // must never block the user's on-screen confirmation, and without
    // DEMO_NOTIFY_EMAIL configured the notify step is skipped.
    const notifyTo = process.env.DEMO_NOTIFY_EMAIL;
    void sendMail({
      to: data.ownerEmail,
      subject: "Business registration received — SkoraCare",
      text:
        `Hi ${data.ownerName},\n\n` +
        `Thanks for registering ${data.businessName} with SkoraCare. ` +
        `Our team will review your registration and contact you within one business day ` +
        `to activate your business dashboard.\n\n— SkoraCare`,
    }).then((sent) => {
      if (notifyTo) {
        void sendMail({
          to: notifyTo,
          subject: "New business registration",
          text:
            `New business registration request:\n\n` +
            `Owner: ${data.ownerName} (${data.ownerEmail}, ${data.ownerPhone})\n` +
            `Business: ${data.businessName}\n` +
            `Clinic: ${data.clinicName}, ${data.clinicAddress}, ${data.clinicPhone}\n` +
            `Doctors: ${data.doctorsCount ?? "—"}\n` +
            `Owner is also a doctor: ${data.ownerIsDoctor ? "Yes" : "No"}` +
            (data.ownerIsDoctor
              ? ` (${data.ownerSpecialization ?? "specialization not given"}, ${data.ownerQualification ?? "qualification not given"})`
              : "") +
            `\n` +
            `Message: ${data.message || "—"}`,
        }).catch(() => undefined);
      }
      return sent;
    }).catch(() => undefined);
  } catch {
    return { success: false, error: "Could not save your registration. Please try again." };
  }

  return { success: true, error: null };
}
