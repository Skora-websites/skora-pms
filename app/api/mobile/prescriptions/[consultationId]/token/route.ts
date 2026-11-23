import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import { consultations } from "@/lib/db/schema";
import { requireApiRole } from "@/lib/auth/guard";
import { apiError, apiOk } from "@/app/api/mobile/_helpers";
import { generateFileAccessToken } from "@/lib/security/access-tokens";

export const runtime = "nodejs";

/**
 * GET /api/mobile/prescriptions/[consultationId]/token
 * Generates a signed access token for opening the prescription PDF in external/in-app viewers.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ consultationId: string }> }
) {
  const user = await requireApiRole(["doctor", "patient", "admin", "super_admin", "receptionist"]);
  if (user instanceof Response) return user;

  const { consultationId: raw } = await params;
  const consultationId = Number(raw);
  if (!Number.isInteger(consultationId) || consultationId <= 0) {
    return apiError("Invalid consultation ID", 400);
  }

  const [consult] = await db
    .select({
      id: consultations.id,
      doctorId: consultations.doctorId,
      patientId: consultations.patientId,
    })
    .from(consultations)
    .where(and(eq(consultations.id, consultationId), isNull(consultations.deletedAt)))
    .limit(1);

  if (!consult) {
    return apiError("Prescription not found", 404);
  }

  // Patient may only view their own prescription
  if (user.role === "patient" && consult.patientId !== user.id) {
    return apiError("Unauthorized", 403);
  }

  // Doctor may only view prescriptions they issued
  if (user.role === "doctor" && consult.doctorId !== user.id) {
    return apiError("Unauthorized", 403);
  }

  const token = generateFileAccessToken("prescription", consultationId, 3600);
  const url = `/api/prescriptions/${consultationId}?token=${token}`;

  return apiOk({ token, url });
}
