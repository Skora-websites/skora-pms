import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { users, appointments, consultations, testBookings } from "@/lib/db/schema";
import { getPatientById, getPatientPhotoPath } from "@/lib/queries/doctor";
import { getBusinessScope } from "@/lib/auth/scope";
import { requireApiUser } from "@/lib/auth/guard";
import { apiError, apiOk, anchorDoctorId } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/patients/[id] — one patient's full record.
 *
 * Wraps `getPatientById` (lib/queries/doctor.ts:240) and `getPatientPhotoPath`
 * (lib/queries/doctor.ts:287). The patient is looked up by the session's
 * practice-anchor doctor id, or within the admin/manager's scoped doctors.
 */
export async function GET(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "patients", "read");
  if (!gate.ok) return denialResponse(gate);

  const { id } = await params;
  const patientId = Number(id);
  if (!Number.isInteger(patientId)) {
    return apiError("Invalid patient", 400);
  }

  let doctorId = anchorDoctorId(user);
  if (user.role === "admin" || user.role === "manager") {
    const scope = await getBusinessScope();
    if (scope.doctorIds.length === 0) return apiError("Patient not found", 404);
    const [row] = await db
      .select({ referenceRoleId: users.referenceRoleId })
      .from(users)
      .where(
        and(
          eq(users.id, patientId),
          inArray(users.referenceRoleId, scope.doctorIds)
        )
      );
    if (row?.referenceRoleId) {
      doctorId = row.referenceRoleId;
    } else {
      const [appt] = await db
        .select({ doctorId: appointments.doctorId })
        .from(appointments)
        .where(
          and(
            eq(appointments.patientId, patientId),
            inArray(appointments.doctorId, scope.doctorIds)
          )
        )
        .limit(1);
      if (appt) {
        doctorId = appt.doctorId;
      } else {
        const [consult] = await db
          .select({ doctorId: consultations.doctorId })
          .from(consultations)
          .where(
            and(
              eq(consultations.patientId, patientId),
              inArray(consultations.doctorId, scope.doctorIds)
            )
          )
          .limit(1);
        if (consult) {
          doctorId = consult.doctorId;
        } else {
          const [test] = await db
            .select({ doctorId: testBookings.doctorId })
            .from(testBookings)
            .where(
              and(
                eq(testBookings.patientId, patientId),
                inArray(testBookings.doctorId, scope.doctorIds)
              )
            )
            .limit(1);
          if (test) {
            doctorId = test.doctorId;
          } else {
            return apiError("Patient not found", 404);
          }
        }
      }
    }
  }

  const detail = await getPatientById(doctorId, patientId);
  if (!detail) return apiError("Patient not found", 404);

  const photoPath = await getPatientPhotoPath(detail.patient.id);
  return apiOk({ ...detail, photoPath });
}
