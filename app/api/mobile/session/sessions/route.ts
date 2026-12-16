import { desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { withApi, ApiError } from "@/app/api/mobile/_helpers";
import { getCurrentJti } from "@/lib/auth/session";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/session/sessions — the caller's active sessions
 * (specs/session-lifecycle — remote session revocation).
 *
 * One row per live session: the device label (the bound device id's short
 * form, or the captured user-agent when the session predates device
 * registration), platform, IP, last activity and creation time — everything
 * the owner needs to recognize a stolen session. The CURRENT session is
 * marked so the UI can label it; revoking it is allowed but is the logout
 * flow's job.
 */
export const GET = withApi(async () => {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "profile", "list");
  if (!gate.ok) return denialResponse(gate);

  const currentJti = await getCurrentJti();
  const rows = await db
    .select({
      id: sessions.id,
      ipAddress: sessions.ipAddress,
      userAgent: sessions.userAgent,
      lastActivity: sessions.lastActivity,
      issuedAt: sessions.issuedAt,
      deviceId: sessions.deviceId,
      platform: sessions.platform,
    })
    .from(sessions)
    .where(eq(sessions.userId, user.id))
    .orderBy(desc(sessions.lastActivity));

  return {
    data: {
      currentSessionId: currentJti,
      sessions: rows.map((r) => ({
        id: r.id,
        isCurrent: r.id === currentJti,
        deviceLabel: r.deviceId ? `Device ${r.deviceId.slice(0, 8)}` : (r.userAgent ?? "Unknown client"),
        platform: r.platform,
        ipAddress: r.ipAddress,
        lastActivity: r.lastActivity,
        issuedAt: r.issuedAt,
      })),
    },
  };
});
