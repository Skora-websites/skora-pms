import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * DELETE /api/mobile/session/sessions/{jti} — revoke one of the caller's own
 * sessions remotely (specs/session-lifecycle). The jti is scoped to the
 * authenticated user: another user's session id is indistinguishable from a
 * nonexistent one (404), so the id space is not a revocation oracle.
 */
export const DELETE = withApi<
  [{ params: Promise<{ jti: string }> }]
>(async (req: Request, { params }: { params: Promise<{ jti: string }> }) => {
  const forbidden = csrfGuard(req);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "profile", "delete");
  if (!gate.ok) return denialResponse(gate);

  const { jti } = await params;
  if (!jti || jti.length > 255) {
    throw new ApiError("VALIDATION_FAILED", "Invalid session id.", 400);
  }

  const deleted = await db
    .delete(sessions)
    .where(and(eq(sessions.id, jti), eq(sessions.userId, user.id)));
  if (Number(deleted[0]?.affectedRows ?? 0) !== 1) {
    throw new ApiError("NOT_FOUND", "Session not found.", 404);
  }

  return { data: { revoked: true, sessionId: jti } };
});
