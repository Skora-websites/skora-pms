import { getNotifications, markAsRead, markAllAsRead } from "@/app/doctor/notifications/actions";
import { apiError, apiOk, redirectError, requireDoctorModule } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/notifications — the dashboard's in-app notifications.
 */
export async function GET() {
  const user = await requireDoctorModule("dashboard");
  if (user instanceof Response) return user;

  try {
    const notifications = await getNotifications();
    return apiOk(notifications);
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    return apiError("Could not load notifications", 500);
  }
}

/**
 * POST /api/mobile/doctor/notifications — mark one or all doctor notifications as read.
 */
export async function POST(req: Request) {
  const user = await requireDoctorModule("dashboard");
  if (user instanceof Response) return user;

  try {
    const body = (await req.json().catch(() => ({}))) as { id?: number; all?: boolean };
    if (body.all) {
      await markAllAsRead();
    } else if (body.id != null) {
      await markAsRead(Number(body.id));
    }
    return apiOk({ success: true });
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    return apiError("Could not mark notifications read", 500);
  }
}
