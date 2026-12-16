import { NextResponse } from "next/server";
import { requireApiUser } from "@/lib/auth/guard";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import { getPracticeDoctorIds } from "@/lib/queries/clinic";
import { getHomeVisitPatientDetail } from "@/lib/queries/doctor";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  // Module permission matches the /doctor/home-visits page (audit F-01).
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "home-visits", "read");
  if (!gate.ok) return denialResponse(gate);

  const { id } = await params;
  const patientId = Number(id);
  if (!Number.isInteger(patientId)) return NextResponse.json({ error: "Invalid patient ID" }, { status: 400 });

  // Read scope, not a practice anchor: doctors see strictly their own rows
  // (rule D4); receptionists see the practice they operate in.
  const anchor = resolvePracticeDoctorId(user);
  const doctorIds =
    user.role === "doctor" ? [user.id] : await getPracticeDoctorIds(anchor);

  // A patient outside the scope yields the same 404 as a non-existent one —
  // no existence oracle.
  const data = await getHomeVisitPatientDetail(doctorIds, patientId);
  if (!data) return NextResponse.json({ error: "Patient not found" }, { status: 404 });

  return NextResponse.json(data, { headers: { "Cache-Control": "private, no-store" } });
}