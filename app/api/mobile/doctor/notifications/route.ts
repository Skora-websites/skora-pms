import { getNotificationsPage, markAsRead, markAllAsRead } from "@/app/doctor/notifications/actions";
import { z } from "zod";
import { withApi, ApiError, redirectError, requireMobileUser } from "@/app/api/mobile/_helpers";
import { parseBody } from "@/lib/api/validate";
import { cursorMeta, parseCursorQuery } from "@/lib/api/pagination";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/notifications — the dashboard's in-app notifications.
 */
export const GET = withApi(async (request: Request) => {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "notifications", "list");
  if (!gate.ok) return denialResponse(gate);

  try {
    const cursorKey = parseCursorQuery(request);
    const { rows, hasMore } = await getNotificationsPage(cursorKey?.id);
    const meta = cursorMeta(rows.length + (hasMore ? 1 : 0), 50, rows[rows.length - 1]);
    return { data: rows, meta };
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    if (err instanceof ApiError) throw err; // kernel errors keep their code/status
    // The specific message is kept (a generic 500 would lose it); the kernel
    // adds the code + correlation id around it.
    throw new ApiError("INTERNAL", "Could not load notifications", 500);
  }
});

/**
 * POST /api/mobile/doctor/notifications — mark one or all doctor notifications as read.
 */
export const POST = withApi(async (req: Request) => {
  const user = await requireMobileUser();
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
      await markAllAsRead();
    } else if (body.id != null) {
      await markAsRead(Number(body.id));
    }
    return { data: { success: true } };
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    throw new ApiError("INTERNAL", "Could not mark notifications read", 500);
  }
});
