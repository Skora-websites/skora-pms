import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z } from "zod";

import { db } from "@/lib/db";
import { users } from "@/lib/db/schema";
import { verifyPassword } from "@/lib/auth/password";
import { getCurrentJti, rotateSession } from "@/lib/auth/session";
import { requireApiUser } from "@/lib/auth/guard";
import { withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { parseBody } from "@/lib/api/validate";
import { auditLog } from "@/lib/security/audit-log";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

const reauthSchema = z.object({
  currentPassword: z.string().min(1, "Current password is required."),
});

/**
 * POST /api/mobile/session/reauth — sensitive-operation reauthentication
 * (specs/session-lifecycle; design D9; change task 4.2).
 *
 * The authenticated caller re-proves possession of the account's password;
 * on success the session is ROTATED (fresh identifier + row, the superseded
 * one revoked in the same request — rotateSession) and the fresh cookie is
 * set on THIS response so the native client can capture it and continue the
 * sensitive operation under the new session. A failed verification performs
 * nothing — no rotation, no state change.
 */
export const POST = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "profile", "update");
  if (!gate.ok) return denialResponse(gate);

  const { currentPassword } = await parseBody(request, reauthSchema);

  const [row] = await db
    .select({ password: users.password })
    .from(users)
    .where(eq(users.id, user.id));
  if (!row || !(await verifyPassword(currentPassword, row.password))) {
    await auditLog({ userId: user.id, action: "reauth_failed" });
    throw new ApiError("UNAUTHENTICATED", "Incorrect password.", 401);
  }

  const currentJti = await getCurrentJti();
  if (!currentJti) {
    throw new ApiError("UNAUTHENTICATED", "No active session to reauthenticate.", 401);
  }

  const newJti = await rotateSession(user.id, currentJti);
  await auditLog({
    userId: user.id,
    action: "reauth_succeeded",
    metadata: { fromSession: currentJti, toSession: newJti },
  });

  return NextResponse.json({ data: { rotated: true, sessionId: newJti } });
});
