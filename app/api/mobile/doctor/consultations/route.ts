import { NextRequest } from "next/server";
import { getConsultations } from "@/lib/queries/doctor";
import { audit } from "@/lib/security/audit-log";
import { apiOk, parsePage, requireMobileUser, resolveDoctorScope } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/consultations — the consultation records list.
 *
 * The WEB panel opened up: /doctor/consultations is no longer in
 * DOCTOR_ONLY_PATHS (nav audit §1.3), so receptionists browse it under
 * /receptionist/*. This mobile endpoint stays doctor-only (requireDoctorActor)
 * because the mobile app is the doctor app — it has no receptionist surface.
 *
 * Wraps `getConsultations` (lib/queries/doctor.ts:629) with the same scope
 * and `?page=` handling as `app/doctor/consultations/page.tsx:25`.
 */
export async function GET(request: NextRequest) {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "consultations", "list");
  if (!gate.ok) return denialResponse(gate);

  const page = parsePage(request.nextUrl.searchParams);
  const doctorIds = await resolveDoctorScope(user);
  const { rows, hasMore } = await getConsultations(doctorIds, { page });

  // PHI read trail (audit R3): the consultation records hold diagnoses and
  // prescriptions, so reading the list is itself a recordable access.
  void audit.phiRead(user.id, "consultations", page);

  return apiOk({ rows, hasMore, page });
}
