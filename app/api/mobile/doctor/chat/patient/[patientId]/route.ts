import { and, asc, eq, gt, or, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { appointments, consultations, messages, testBookings, users } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { apiError, apiOk, csrfGuard, anchorDoctorId } from "@/app/api/mobile/_helpers";
import {
  getOrCreateDirectRoom,
  sendDirectMessage,
  toMessageView,
} from "@/lib/domains/chat/service";
import { cursorMeta } from "@/lib/api/pagination";
import { parseQuery } from "@/lib/api/validate";
import { z } from "zod";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/chat/patient/[patientId] — doctor loads direct chat with patient.
 */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ patientId: string }> }
) {
  const user = await requireApiUser();
  if (user instanceof Response) {
    return apiError(user.status === 401 ? "Unauthorized" : "Forbidden", user.status);
  }
  const gate = await authorizeFloor(user, "chat", "read");
  if (!gate.ok) return denialResponse(gate);

  const { patientId: patientIdStr } = await params;
  const patientId = Number(patientIdStr);
  if (!Number.isInteger(patientId) || patientId <= 0) {
    return apiError("Invalid patient ID.", 400);
  }

  // Practice scope (audit run-1, finding doctor-chat-cross-tenant-messaging):
  // a doctor may only open a chat with a PATIENT inside their own practice —
  // the same care-relationship predicate lib/queries/doctor.ts uses for the
  // patients list. Without this, any doctor could message (and notify) any
  // user id on the platform and enumerate user ids via the 404 difference.
  // Out-of-scope and nonexistent ids answer identically (404).
  const doctorId = anchorDoctorId(user);
  const [patient] = await db
    .select({
      id: users.id,
      name: users.name,
      phone: users.phone,
    })
    .from(users)
    .where(
      and(
        eq(users.id, patientId),
        eq(users.role, "patient"),
        or(
          eq(users.referenceRoleId, doctorId),
          sql`EXISTS (SELECT 1 FROM ${appointments} WHERE ${appointments.doctorId} = ${doctorId} AND ${appointments.patientId} = ${users.id})`,
          sql`EXISTS (SELECT 1 FROM ${consultations} WHERE ${consultations.doctorId} = ${doctorId} AND ${consultations.patientId} = ${users.id})`,
          sql`EXISTS (SELECT 1 FROM ${testBookings} WHERE ${testBookings.doctorId} = ${doctorId} AND ${testBookings.patientId} = ${users.id})`
        )
      )
    );

  if (!patient) {
    return apiError("Patient not found.", 404);
  }

  const roomId = await getOrCreateDirectRoom(patientId, doctorId);

  // Keyset catch-up page (specs/api-platform pagination): `?after=<id>`
  // returns the messages NEWER than that id, bounded at 100 with
  // `meta.nextCursor`/`hasMore` at the envelope's top level (the raw numeric
  // id, since the polling client already holds it). Without the param the
  // historical behavior — the oldest 100 — is exact.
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
    toMessageView(m, user.id, "User")
  );

  const body = {
    patient: {
      id: Number(patient.id),
      name: patient.name,
      phone: patient.phone,
    },
    messages: formattedMessages,
  };
  if (!afterId) return apiOk(body);
  return NextResponse.json({
    data: body,
    meta: cursorMeta(rawMessages.length, 100, pageRows[pageRows.length - 1]),
  });
}

/**
 * POST /api/mobile/doctor/chat/patient/[patientId] — doctor sends message to patient.
 */
export async function POST(
  request: Request,
  { params }: { params: Promise<{ patientId: string }> }
) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const user = await requireApiUser();
  if (user instanceof Response) {
    return apiError(user.status === 401 ? "Unauthorized" : "Forbidden", user.status);
  }

  const { patientId: patientIdStr } = await params;
  const patientId = Number(patientIdStr);
  if (!Number.isInteger(patientId) || patientId <= 0) {
    return apiError("Invalid patient ID.", 400);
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

  // Practice scope — same predicate as the GET path (audit run-1): only the
  // doctor's own patients are reachable, out-of-scope ids answer 404.
  const doctorId = anchorDoctorId(user);
  const [patient] = await db
    .select({ id: users.id })
    .from(users)
    .where(
      and(
        eq(users.id, patientId),
        eq(users.role, "patient"),
        or(
          eq(users.referenceRoleId, doctorId),
          sql`EXISTS (SELECT 1 FROM ${appointments} WHERE ${appointments.doctorId} = ${doctorId} AND ${appointments.patientId} = ${users.id})`,
          sql`EXISTS (SELECT 1 FROM ${consultations} WHERE ${consultations.doctorId} = ${doctorId} AND ${consultations.patientId} = ${users.id})`,
          sql`EXISTS (SELECT 1 FROM ${testBookings} WHERE ${testBookings.doctorId} = ${doctorId} AND ${testBookings.patientId} = ${users.id})`
        )
      )
    );
  if (!patient) {
    return apiError("Patient not found.", 404);
  }

  const roomId = await getOrCreateDirectRoom(patientId, doctorId);

  const message = await sendDirectMessage({
    roomId,
    senderId: user.id,
    recipientId: patientId,
    senderName: user.name || "Doctor",
    recipientRole: "patient",
    content,
    notifyTitle: `Message from Dr. ${user.name} 🩺`,
    notifyLink: `/chat/${doctorId}`,
  });

  return apiOk({ success: true, message });
}
