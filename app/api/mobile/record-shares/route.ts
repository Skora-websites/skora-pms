import { requireApiUser } from "@/lib/auth/guard";
import { withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { parseBody } from "@/lib/api/validate";
import { z } from "zod";
import { and, eq, gt } from "drizzle-orm";
import { db } from "@/lib/db";
import { recordShareGrants, users } from "@/lib/db/schema";
import { auditLog } from "@/lib/security/audit-log";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * Cross-clinic record sharing (specs/tenant-isolation; change task 3.2).
 *
 * TWO steps, both server-audited:
 *   POST (request)   — a treating DOCTOR requests a share of a patient's
 *                      designated categories; the grant is created PENDING
 *                      consent with a validity window.
 *   PATCH (consent)  — THE PATIENT records consent (the app's share-decision
 *                      surface); only then does the grant become active —
 *                      `hasActiveShareGrant` matches status 'active' only.
 *   DELETE (revoke)  — the patient (or the receiving doctor) revokes.
 *
 * The receiving doctor's READS ride the share edge inside the object layer;
 * writes through a share edge are refused there by construction.
 */

const SHARE_CATEGORIES = ["appointments", "prescriptions", "reports", "bills"] as const;

const requestSchema = z.object({
  patientEmail: z.string().trim().toLowerCase().email("A valid patient email is required."),
  categories: z.array(z.enum(SHARE_CATEGORIES)).min(1, "Select at least one record category."),
  /** The share's validity window in hours (default 72, max 30 days). */
  validHours: z.coerce.number().int().min(1).max(720).default(72),
});

const consentSchema = z.object({
  grantId: z.coerce.number().int().positive(),
  decision: z.enum(["consent", "decline"]),
});

/** POST — a treating doctor requests the share (pending patient consent). */
export const POST = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  // A treating clinician requests: doctor role + patients read authority.
  const gate = await authorizeFloor(user, "patients", "read");
  if (!gate.ok) return denialResponse(gate, request);
  if (user.role !== "doctor") {
    return denialResponse(
      { ok: false, status: 403, code: "AUTHZ_ROLE_DENIED", reason: "Only treating doctors request record shares." },
      request
    );
  }

  const body = await parseBody(request, requestSchema);

  const [patient] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.email, body.patientEmail), eq(users.role, "patient")))
    .limit(1);
  if (!patient) {
    throw new ApiError("VALIDATION_FAILED", "No patient account found for that email.", 400);
  }

  const [grant] = await db
    .insert(recordShareGrants)
    .values({
      originDoctorId: user.id,
      receivingDoctorId: user.id, // the requester IS the receiving doctor
      patientUserId: patient.id,
      categories: body.categories,
      basis: "consent",
      // Pending consent: `hasActiveShareGrant` matches status 'active' only,
      // so a pending grant is inert until the patient consents.
      status: "pending" as never,
      validUntil: new Date(Date.now() + body.validHours * 3600_000),
      createdByUserId: user.id,
    })
    .$returningId();

  await auditLog({
    userId: user.id,
    action: "share_grant_requested",
    metadata: { grantId: Number(grant.id), patientUserId: patient.id, categories: body.categories },
  });

  return {
    data: { requested: true, grantId: Number(grant.id), pendingConsent: true },
  };
});

/** PATCH — the patient consents to (or declines) a pending share. The grant
 * must belong to THIS patient — a patient decides only their own share. */
export const PATCH = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.role !== "patient") {
    return denialResponse(
      { ok: false, status: 403, code: "AUTHZ_ROLE_DENIED", reason: "Only the patient decides a share request." },
      request
    );
  }

  const body = await parseBody(request, consentSchema);

  const [grant] = await db
    .select()
    .from(recordShareGrants)
    .where(and(eq(recordShareGrants.id, body.grantId), eq(recordShareGrants.patientUserId, user.id)))
    .limit(1);
  if (!grant) {
    throw new ApiError("NOT_FOUND", "No such share request.", 404);
  }

  if (body.decision === "consent") {
    await db.update(recordShareGrants).set({ status: "active" }).where(eq(recordShareGrants.id, grant.id));
    await auditLog({
      userId: user.id,
      action: "share_grant_consented",
      metadata: { grantId: grant.id, receivingDoctorId: grant.receivingDoctorId },
    });
    return { data: { consented: true } };
  }

  await db.update(recordShareGrants).set({ status: "revoked" }).where(eq(recordShareGrants.id, grant.id));
  await auditLog({
    userId: user.id,
    action: "share_grant_revoked",
    metadata: { grantId: grant.id, by: "patient_decline" },
  });
  return { data: { declined: true } };
});

/** DELETE — the patient (or the receiving doctor) revokes a share. */
export const DELETE = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.role !== "patient" && user.role !== "doctor") {
    return denialResponse(
      { ok: false, status: 403, code: "AUTHZ_ROLE_DENIED", reason: "Only the patient or the receiving doctor revokes a share." },
      request
    );
  }

  const grantId = Number(new URL(request.url).searchParams.get("grantId"));
  if (!Number.isInteger(grantId) || grantId <= 0) {
    throw new ApiError("VALIDATION_FAILED", "grantId is required.", 400);
  }

  // Scoping: the patient owns the grant; a doctor must be its receiver —
  // another doctor's grant answers 404 (the id space is not an oracle).
  const scope =
    user.role === "patient"
      ? eq(recordShareGrants.patientUserId, user.id)
      : eq(recordShareGrants.receivingDoctorId, user.id);

  const revoked = await db
    .update(recordShareGrants)
    .set({ status: "revoked" })
    .where(and(eq(recordShareGrants.id, grantId), scope, gt(recordShareGrants.id, 0)));

  if (Number(revoked[0]?.affectedRows ?? 0) === 0) {
    throw new ApiError("NOT_FOUND", "No such share grant.", 404);
  }

  await auditLog({
    userId: user.id,
    action: "share_grant_revoked",
    metadata: { grantId, by: user.role },
  });

  return { data: { revoked: true } };
});

/** GET — the caller's share surface: a patient sees requests to decide; a
 * doctor sees the grants they receive. */
export const GET = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  if (user.role !== "patient" && user.role !== "doctor") {
    return denialResponse(
      { ok: false, status: 403, code: "AUTHZ_ROLE_DENIED", reason: "Shares are visible to the patient and the receiving doctor." },
      request
    );
  }

  const scope =
    user.role === "patient"
      ? eq(recordShareGrants.patientUserId, user.id)
      : eq(recordShareGrants.receivingDoctorId, user.id);

  const rows = await db
    .select({
      id: recordShareGrants.id,
      status: recordShareGrants.status,
      basis: recordShareGrants.basis,
      categories: recordShareGrants.categories,
      validFrom: recordShareGrants.validFrom,
      validUntil: recordShareGrants.validUntil,
    })
    .from(recordShareGrants)
    .where(scope);

  return { data: { grants: rows } };
});
