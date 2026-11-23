import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";
import { requireApiRole } from "@/lib/auth/guard";
import { markPatientNotificationRead, markAllPatientNotificationsRead } from "@/app/patient/notifications/actions";
import { apiError, apiOk, redirectError } from "../../_helpers";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/notifications — in-app notifications for the caller patient.
 */
export async function GET() {
  const user = await requireApiRole(["patient"]);
  if (user instanceof Response) return user;

  const rows = await db
    .select({
      id: notifications.id,
      title: notifications.title,
      message: notifications.message,
      type: notifications.type,
      link: notifications.link,
      read: notifications.read,
      createdAt: notifications.createdAt,
    })
    .from(notifications)
    .where(eq(notifications.userId, user.id))
    .orderBy(desc(notifications.createdAt))
    .limit(50);

  return apiOk(rows);
}

/**
 * POST /api/mobile/patient/notifications — mark one or all patient notifications as read.
 */
export async function POST(req: Request) {
  const user = await requireApiRole(["patient"]);
  if (user instanceof Response) return user;

  try {
    const body = (await req.json().catch(() => ({}))) as { id?: number; all?: boolean };
    if (body.all) {
      await markAllPatientNotificationsRead();
    } else if (body.id != null) {
      await markPatientNotificationRead(Number(body.id));
    }
    return apiOk({ success: true });
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    return apiError("Could not mark notifications read", 500);
  }
}
