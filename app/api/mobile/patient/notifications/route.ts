import { desc, eq, lt, and } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { parseBody } from "@/lib/api/validate";
import { cursorMeta, parseCursorQuery } from "@/lib/api/pagination";
import { markPatientNotificationRead, markAllPatientNotificationsRead } from "@/app/patient/notifications/actions";
import { withApi, ApiError, redirectError } from "../../_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/notifications — in-app notifications for the caller
 * patient, keyset-cursor paginated (`?cursor=` pages older rows; design D8).
 */
export const GET = withApi(async (request: Request) => {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "notifications", "list");
  if (!gate.ok) return denialResponse(gate);

  const cursorKey = parseCursorQuery(request);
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
    .where(
      cursorKey
        ? and(eq(notifications.userId, user.id), lt(notifications.id, cursorKey.id))
        : eq(notifications.userId, user.id)
    )
    .orderBy(desc(notifications.id))
    .limit(51);

  const page = rows.slice(0, 50);
  return { data: page, meta: cursorMeta(rows.length, 50, page[page.length - 1]) };
});

/**
 * POST /api/mobile/patient/notifications — mark one or all patient notifications as read.
 */
export const POST = withApi(async (req: Request) => {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "notifications", "update");
  if (!gate.ok) return denialResponse(gate);

  try {
    const body = await parseBody(
      req,
      z.object({
        id: z.coerce.number().int().positive().optional(),
        all: z.boolean().optional(),
      })
    );
    if (body.all) {
      await markAllPatientNotificationsRead();
    } else if (body.id != null) {
      await markPatientNotificationRead(Number(body.id));
    }
    return { data: { success: true } };
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    // The specific message is kept (a generic 500 would lose it); the kernel
    // adds the code + correlation id around it.
    throw new ApiError("INTERNAL", "Could not mark notifications read", 500);
  }
});
