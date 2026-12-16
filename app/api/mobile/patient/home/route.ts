import {
  getPatientConsultations,
  getPatientStats,
  getUpcomingPatientAppointments,
} from "@/lib/queries/patient";
import { apiOk, requireMobileUser } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/home — the patient dashboard payload.
 *
 * Wraps the exact helpers `app/patient/page.tsx` reads (one `Promise.all`),
 * so the app renders the same KPI cards, upcoming list and recent
 * consultations the web dashboard does. Scoping is the caller's own
 * `patientId` (from the session, never the request).
 */
export async function GET() {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "appointments", "read");
  if (!gate.ok) return denialResponse(gate);

  const [stats, upcomingAppointments, consultations] = await Promise.all([
    getPatientStats(user.id),
    getUpcomingPatientAppointments(user.id),
    getPatientConsultations(user.id),
  ]);

  return apiOk({
    greetingName: user.name,
    stats,
    upcomingAppointments,
    consultations,
  });
}
