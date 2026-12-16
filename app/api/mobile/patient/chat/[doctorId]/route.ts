import { and, asc, eq, gt } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { messages, users } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";
import { getOrCreateDirectRoom, sendDirectMessage, toMessageView } from "@/lib/domains/chat/service";
import { cursorMeta } from "@/lib/api/pagination";
import { parseQuery } from "@/lib/api/validate";
import { z } from "zod";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/chat/[doctorId] — patient loads direct chat with doctor.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ doctorId: string }> }
) {
  const user = await requireApiUser();
  if (user instanceof Response) {
    return apiError(user.status === 401 ? "Unauthorized" : "Forbidden", user.status);
  }
  const gate = await authorizeFloor(user, "chat", "read");
  if (!gate.ok) return denialResponse(gate);

  const { doctorId: doctorIdStr } = await params;
  const doctorId = Number(doctorIdStr);
  if (!Number.isInteger(doctorId) || doctorId <= 0) {
    return apiError("Invalid doctor ID.", 400);
  }

  const [doctor] = await db
    .select({
      id: users.id,
      name: users.name,
      qualification: users.qualification,
    })
    .from(users)
    .where(eq(users.id, doctorId));

  if (!doctor) {
    return apiError("Doctor not found.", 404);
  }

  const roomId = await getOrCreateDirectRoom(user.id, doctorId);

  // Keyset catch-up page (specs/api-platform pagination): `?after=<id>`
  // returns the messages NEWER than that id (the poller's "what did I miss"
  // read), bounded at 100 with `meta.nextCursor`/`hasMore`. Appended rows
  // can never shift or duplicate a keyset page the way an offset would. The
  // raw numeric id (not an opaque token) is deliberate: the polling client
  // already holds its last message id and must be able to name it. Without
  // the param the historical behavior — the oldest 100 — is exact.
  const { after } = parseQuery(request, z.object({ after: z.coerce.number().int().positive().optional() }));
  const afterId = after ?? null;
  const rawMessages = await db
    .select({
      id: messages.id,
      content: messages.content,
      senderId: messages.senderId,
      senderName: users.name,
      timestamp: messages.timestamp,
    })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.senderId))
    .where(
      afterId
        ? and(eq(messages.chatRoomId, roomId), gt(messages.id, afterId))
        : eq(messages.chatRoomId, roomId)
    )
    .orderBy(asc(messages.timestamp), asc(messages.id))
    .limit(101);

  const pageRows = rawMessages.slice(0, 100);

  const formattedMessages = pageRows.map((m) =>
    toMessageView(m, user.id, "Doctor")
  );

  const body = {
    doctor: {
      id: Number(doctor.id),
      name: doctor.name,
      qualification: doctor.qualification,
    },
    messages: formattedMessages,
  };
  if (!afterId) return apiOk(body);
  // Catch-up pages carry `meta` at the envelope's top level, next to `data`
  // (CursorMeta.nextCursor is the last message id as a string, or null at end).
  return NextResponse.json({
    data: body,
    meta: cursorMeta(rawMessages.length, 100, pageRows[pageRows.length - 1]),
  });
}

/**
 * POST /api/mobile/patient/chat/[doctorId] — patient sends direct message to doctor.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ doctorId: string }> }
) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const user = await requireApiUser();
  if (user instanceof Response) {
    return apiError(user.status === 401 ? "Unauthorized" : "Forbidden", user.status);
  }
  const gate = await authorizeFloor(user, "chat", "create");
  if (!gate.ok) return denialResponse(gate);

  const { doctorId: doctorIdStr } = await params;
  const doctorId = Number(doctorIdStr);
  if (!Number.isInteger(doctorId) || doctorId <= 0) {
    return apiError("Invalid doctor ID.", 400);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError("Invalid input: JSON body required.", 400);
  }

  const raw = (body ?? {}) as Record<string, unknown>;
  const content = String(raw.content ?? "").trim();
  if (!content) return apiError("Message cannot be empty.", 400);
  if (content.length > 5000) return apiError("Message must be at most 5000 characters.", 400);

  const roomId = await getOrCreateDirectRoom(user.id, doctorId);

  const message = await sendDirectMessage({
    roomId,
    senderId: user.id,
    recipientId: doctorId,
    senderName: user.name || "Patient",
    recipientRole: "doctor",
    content,
  });

  return apiOk({ success: true, message });
}
