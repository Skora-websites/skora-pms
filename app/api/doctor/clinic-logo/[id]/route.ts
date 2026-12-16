import { NextRequest } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { doctorClinics } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import { getBusinessScope } from "@/lib/auth/scope";
import { resolveWithinStorage } from "@/lib/utils/uploads";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
};

/**
 * Serve a clinic logo. Logos are not PHI but are stored outside public/
 * for consistency — only authenticated staff can view them.
 *
 * Gate per dashboard tier (lib/auth/permissions.ts semantics):
 *   - doctor / receptionist → the clinic's owning doctor (or their practice);
 *   - admin tier (business owner / clinic manager) → clinics inside the
 *     viewer's business scope (owner sees all, manager only assigned ones);
 *   - everyone else → 403.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Matches /admin/schedule → "schedule" module in ADMIN_ROUTE_PERMISSIONS.
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "schedule", "read");
  if (!gate.ok) return denialResponse(gate);

  const { id } = await params;
  const clinicId = Number(id);
  if (!Number.isInteger(clinicId)) return new Response("Not found", { status: 404 });

  const [clinic] = await db
    .select({ clinicLogo: doctorClinics.clinicLogo, doctorId: doctorClinics.doctorId })
    .from(doctorClinics)
    .where(eq(doctorClinics.id, clinicId));
  if (!clinic?.clinicLogo) return new Response("Not found", { status: 404 });

  if (user.role === "doctor" || user.role === "receptionist") {
    const doctorId = resolvePracticeDoctorId(user);
    if (clinic.doctorId !== doctorId) return new Response("Forbidden", { status: 403 });
  } else if (user.role === "admin" || user.role === "manager") {
    const scope = await getBusinessScope();
    if (!scope.clinicIds.includes(clinicId)) return new Response("Forbidden", { status: 403 });
  } else {
    return new Response("Forbidden", { status: 403 });
  }

  // Legacy rows store "uploads/clinic/x.jpg" (old public/uploads layout);
  // new rows store "clinic/x.jpg". Strip the stale prefix so both resolve
  // against storage/uploads/.
  const relative = clinic.clinicLogo.replace(/^uploads\//, "");
  const ext = path.extname(relative).toLowerCase();
  const contentType = CONTENT_TYPES[ext];
  if (!contentType) return new Response("Unsupported file", { status: 415 });

  const resolved = resolveWithinStorage(relative);
  if (!resolved) return new Response("Forbidden", { status: 403 });

  try {
    const bytes = await fs.readFile(resolved);
    return new Response(bytes, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
