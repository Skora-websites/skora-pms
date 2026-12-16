import { NextRequest, NextResponse } from "next/server";
import { getAvailableSlots } from "@/lib/queries/available-slots";
import { requireApiUser } from "@/lib/auth/guard";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import { getBusinessScope } from "@/lib/auth/scope";
import { getPracticeDoctorIds } from "@/lib/queries/clinic";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/doctor/available-slots?doctor_id=N&date=YYYY-MM-DD
 *
 * Staff-tier mirror of `/api/patient/available-slots`: free time slots for a
 * doctor on a date, for the staff booking form (Book Appointment). The
 * slot-building logic lives in `getAvailableSlots` so the patient, mobile and
 * staff clients can never drift apart.
 *
 * Scoped like every staff read: the requested doctor must sit inside the
 * caller's practice (doctor/receptionist) or business (owner/manager) scope.
 */
export async function GET(request: NextRequest) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "schedule", "list");
  if (!gate.ok) return denialResponse(gate);

  const { searchParams } = request.nextUrl;
  const doctorId = Number(searchParams.get("doctor_id"));
  const date = searchParams.get("date") ?? "";

  if (!doctorId || !Number.isInteger(doctorId) || doctorId <= 0) {
    return NextResponse.json({ error: "Invalid doctor" }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  let allowedIds: number[];
  if (user.role === "admin" || user.role === "manager") {
    const scope = await getBusinessScope();
    allowedIds = scope.doctorIds;
  } else {
    const anchor = resolvePracticeDoctorId(user);
    allowedIds = await getPracticeDoctorIds(anchor);
  }
  if (!allowedIds.includes(doctorId)) {
    return NextResponse.json({ error: "Doctor not found in your practice" }, { status: 404 });
  }

  return NextResponse.json(await getAvailableSlots(doctorId, date));
}
