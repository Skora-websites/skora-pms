import { getDashboardStats } from "@/lib/queries/analytics";
import {
  getRecentAppointments,
  getTodaysAppointments,
  isPracticeWideUser,
} from "@/lib/queries/doctor";
import { apiOk, requireMobileUser, resolveDoctorScope } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/home — greeting + today's schedule + recent.
 *
 * Mirrors `app/doctor/page.tsx` branch-for-branch: a receptionist (practice
 * staff) gets the whole practice's queue, a member doctor gets strictly
 * their own rows (privacy rule D4). The module permission is the page's
 * `dashboard` perm from DOCTOR_ROUTE_PERMISSIONS.
 *
 * Wrapped helpers, all as the page calls them:
 *  - getTodaysAppointments / getPracticeTodaysAppointments (doctor.ts:115/:124)
 *  - getRecentAppointments / getPracticeRecentAppointments (doctor.ts:154/:165)
 *  - getDashboardStats (analytics.ts:425)
 */
export async function GET() {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "appointments", "read");
  if (!gate.ok) return denialResponse(gate);

  // Scope: receptionists see the whole practice; clinic-owner doctors see
  // their practice's doctors too (listDoctorIdsFor) — this MUST match the
  // appointments list route's resolveDoctorScope, otherwise the owner's
  // "Today's Scheduled Clinic Queue" is empty while the appointments screen
  // shows rows booked against the practice's other doctor profiles.
  const isPracticeWide = isPracticeWideUser(user.role);
  const scope = await resolveDoctorScope(user);

  const [todays, recent, stats] = await Promise.all([
    getTodaysAppointments(scope),
    getRecentAppointments(scope, 6),
    getDashboardStats(scope),
  ]);

  return apiOk({
    greetingName: user.name,
    isPracticeWide,
    // The stored duty flag, so the app's toggle reflects the server state on
    // remount instead of resetting to OFFLINE while dispatch still sees the
    // doctor as on duty.
    onDuty: user.onDuty ?? false,
    todaysAppointments: todays,
    recentAppointments: recent,
    stats,
  });
}
