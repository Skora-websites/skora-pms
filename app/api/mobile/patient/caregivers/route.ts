import { requireApiUser } from "@/lib/auth/guard";
import { withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { parseBody } from "@/lib/api/validate";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { caregiverGrants, users } from "@/lib/db/schema";
import { auditLog } from "@/lib/security/audit-log";
import { authorizeFloor, denialResponse, type AuthzDeny } from "@/lib/authz/http";
import type { CurrentUser } from "@/lib/auth/user";

export const runtime = "nodejs";

/**
 * The record categories a caregiver grant may name (specs/tenant-isolation;
 * design D5 — the proposal's starting set). Identity, emergency and
 * financial-core objects are NOT grantable (entityCategory in lib/authz/
 * objects.ts refuses them; sos-case and documents have no category).
 */
const GRANTABLE_CATEGORIES = ["appointments", "prescriptions", "reports", "bills"] as const;

const grantSchema = z.object({
  guardianEmail: z.string().trim().toLowerCase().email("A valid caregiver email is required."),
  categories: z.array(z.enum(GRANTABLE_CATEGORIES)).min(1, "Select at least one record category."),
});

/** This surface is patient SELF-SERVICE: the caller grants access to THEIR
 * OWN records, so the role floor is the patient role (the engine still
 * governs every subsequent data read through the grant edge). Returns the
 * user, or an AuthzDeny — a Response never reaches denialResponse. */
async function requirePatientCaller(): Promise<
  { ok: true; user: CurrentUser }
  | AuthzDeny
> {
  const user = await requireApiUser();
  if (user instanceof Response) {
    return { ok: false, status: 401, code: "UNAUTHENTICATED", reason: "Unauthorized" };
  }
  const gate = await authorizeFloor(user, "patients", "read");
  if (!gate.ok) return gate; // verdict-shaped refusal
  if (user.role !== "patient") {
    return { ok: false, status: 403, code: "AUTHZ_ROLE_DENIED", reason: "Only patients manage caregiver grants." };
  }
  return { ok: true, user };
}

/** POST — grant a caregiver scoped read access to the caller's records.
 * Idempotent per pair: re-granting updates categories and reactivates a
 * revoked grant. Write access is never granted — the object layer's
 * caregiver edge is read-only by construction. */
export const POST = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const caller = await requirePatientCaller();
  if (!caller.ok) return denialResponse(caller, request);
  const user = caller.user;

  const body = await parseBody(request, grantSchema);

  // The caregiver must be an EXISTING account — grants never create users.
  const [guardian] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.email, body.guardianEmail))
    .limit(1);
  if (!guardian) {
    throw new ApiError("VALIDATION_FAILED", "No SkoraCare account found for that email.", 400);
  }
  if (guardian.id === user.id) {
    throw new ApiError("VALIDATION_FAILED", "You cannot grant access to yourself.", 400);
  }

  const [existing] = await db
    .select()
    .from(caregiverGrants)
    .where(
      and(eq(caregiverGrants.guardianUserId, guardian.id), eq(caregiverGrants.patientUserId, user.id))
    )
    .limit(1);

  if (existing) {
    await db
      .update(caregiverGrants)
      .set({ categories: body.categories, status: "active", revokedAt: null })
      .where(eq(caregiverGrants.id, existing.id));
  } else {
    await db.insert(caregiverGrants).values({
      guardianUserId: guardian.id,
      patientUserId: user.id,
      categories: body.categories,
      grantedByUserId: user.id,
    });
  }

  await auditLog({
    userId: user.id,
    action: "caregiver_grant_updated",
    metadata: { guardianUserId: guardian.id, categories: body.categories },
  });

  return {
    data: {
      granted: true,
      guardian: { id: guardian.id, name: guardian.name },
      categories: body.categories,
    },
  };
});

/** DELETE — revoke immediately (specs/tenant-isolation): the very next
 * decision for that pair stops consulting the grant. */
export const DELETE = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const caller = await requirePatientCaller();
  if (!caller.ok) return denialResponse(caller, request);
  const user = caller.user;

  const guardianEmail = new URL(request.url).searchParams.get("guardianEmail")?.trim().toLowerCase();
  if (!guardianEmail) {
    throw new ApiError("VALIDATION_FAILED", "guardianEmail is required.", 400);
  }

  const [guardian] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.email, guardianEmail))
    .limit(1);
  if (!guardian) {
    throw new ApiError("NOT_FOUND", "No such caregiver.", 404);
  }

  const revoked = await db
    .update(caregiverGrants)
    .set({ status: "revoked", revokedAt: new Date() })
    .where(
      and(eq(caregiverGrants.guardianUserId, guardian.id), eq(caregiverGrants.patientUserId, user.id))
    );

  if (Number(revoked[0]?.affectedRows ?? 0) === 0) {
    throw new ApiError("NOT_FOUND", "No active grant for that caregiver.", 404);
  }

  await auditLog({
    userId: user.id,
    action: "caregiver_grant_revoked",
    metadata: { guardianUserId: guardian.id },
  });

  return { data: { revoked: true } };
});

/** GET — the caller's grants (the management surface: who can read what). */
export const GET = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const caller = await requirePatientCaller();
  if (!caller.ok) return denialResponse(caller, request);
  const user = caller.user;

  const rows = await db
    .select({
      guardianUserId: caregiverGrants.guardianUserId,
      guardianName: users.name,
      guardianEmail: users.email,
      categories: caregiverGrants.categories,
      status: caregiverGrants.status,
      grantedAt: caregiverGrants.grantedAt,
    })
    .from(caregiverGrants)
    .innerJoin(users, eq(users.id, caregiverGrants.guardianUserId))
    .where(eq(caregiverGrants.patientUserId, user.id));

  return { data: { grants: rows } };
});
