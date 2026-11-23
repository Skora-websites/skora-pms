import { getAdminNotifications, markAdminNotificationRead, markAllAdminNotificationsRead } from "@/app/admin/notifications/actions";
import { apiError, apiOk, redirectError, requireAdminActor } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

/**
 * GET /api/mobile/admin/notifications — the admin tier's in-app notifications.
 */
export async function GET() {
  const actor = await requireAdminActor("/admin/notifications");
  if (actor instanceof Response) return actor;

  try {
    const notifications = await getAdminNotifications();
    return apiOk(notifications);
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    return apiError("Could not load notifications", 500);
  }
}

/**
 * POST /api/mobile/admin/notifications — mark one or all admin notifications as read.
 */
export async function POST(req: Request) {
  const actor = await requireAdminActor("/admin/notifications");
  if (actor instanceof Response) return actor;

  try {
    const body = (await req.json().catch(() => ({}))) as { id?: number; all?: boolean };
    if (body.all) {
      await markAllAdminNotificationsRead();
    } else if (body.id != null) {
      await markAdminNotificationRead(Number(body.id));
    }
    return apiOk({ success: true });
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    return apiError("Could not mark notifications read", 500);
  }
}
