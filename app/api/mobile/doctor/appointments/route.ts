import { getPracticeAppointments } from "@/lib/queries/doctor";
import { withApi, parsePage, requireMobileUser, resolveDoctorScope } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/appointments — the practice's appointment list,
 * paginated with `?page=`.
 *
 * Mirrors `app/doctor/appointments/page.tsx`: same scope resolution
 * (`resolvePracticeDoctorId` + `listDoctorIdsFor`, so a clinic owner and
 * their receptionist see the practice and a member doctor sees only
 * themselves — never a peer's), same `?page=` clamping, and the same
 * `status` / `date` filter values the tab pills send. Conflict detection
 * reuses the existing byte route `GET /api/doctor/appointments/booked-times`.
 */
export const GET = withApi(async (request: Request) => {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "appointments", "list");
  if (!gate.ok) return denialResponse(gate);

  const { searchParams } = new URL(request.url);
  const status = searchParams.get("status") ?? "all";
  const date = searchParams.get("date") ?? undefined;
  const page = parsePage(searchParams);

  const doctorIds = await resolveDoctorScope(user);
  const { rows, hasMore } = await getPracticeAppointments(
    doctorIds,
    { status, date },
    { page }
  );

  return { data: { rows, hasMore, page } };
});
