import "server-only";

import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { chatRooms, messages } from "@/lib/db/schema";
import { isDupKey } from "@/lib/db/dup";
import { notifyUser } from "@/lib/notifications/service";
import { nowUtc } from "@/lib/utils/now";

/**
 * The chat domain service (specs/domain-services — one owner per invariant).
 *
 * Extracted from the two mobile chat routes, which each carried their own
 * copy of room resolution and message shaping — the exact duplicate the
 * change retires. Both routes (and any future surface) call THESE functions;
 * the room-name format, the duplicate-create race handling, and the message
 * wire shape have exactly one owner.
 */

/** The deterministic direct-room name for a patient↔doctor pair. */
export function directRoomName(patientId: number, doctorId: number): string {
  return `direct_p${patientId}_d${doctorId}`;
}

/**
 * Find the direct room for the pair, creating it on first contact. The
 * create race (two first-messages landing together) is closed by the
 * room-name unique constraint: the loser re-reads the winner's row.
 */
export async function getOrCreateDirectRoom(
  patientId: number,
  doctorId: number
): Promise<number> {
  const roomName = directRoomName(patientId, doctorId);
  const [room] = await db
    .select({ id: chatRooms.id })
    .from(chatRooms)
    .where(eq(chatRooms.name, roomName));
  if (room) return Number(room.id);

  try {
    const [created] = await db.insert(chatRooms).values({
      name: roomName,
      type: "direct",
      createdAt: nowUtc(),
      updatedAt: nowUtc(),
    });
    return Number(created.insertId);
  } catch (err) {
    if (isDupKey(err)) {
      const [existing] = await db
        .select({ id: chatRooms.id })
        .from(chatRooms)
        .where(eq(chatRooms.name, roomName));
      if (existing) return Number(existing.id);
    }
    throw err;
  }
}

/** The one wire shape for a chat message row (both directions of the pair). */
export type ChatMessageView = {
  id: number;
  senderId: number;
  senderName: string;
  content: string;
  timestamp: string;
  isMine: boolean;
};

export function toMessageView(
  row: { id: unknown; senderId: unknown; senderName: string | null; content: string; timestamp: Date },
  viewerId: number,
  fallbackSenderName: string
): ChatMessageView {
  return {
    id: Number(row.id),
    senderId: Number(row.senderId),
    senderName: row.senderName || fallbackSenderName,
    content: row.content,
    timestamp: row.timestamp.toISOString(),
    isMine: Number(row.senderId) === Number(viewerId),
  };
}

/** Persist a direct-chat message and notify the recipient. The notification
 * title/link default to the generic form; a caller may override (the doctor
 * side carries the doctor's own title and a deep link). */
export async function sendDirectMessage(opts: {
  roomId: number;
  senderId: number;
  recipientId: number;
  senderName: string;
  recipientRole: "doctor" | "patient";
  content: string;
  notifyTitle?: string;
  notifyLink?: string;
}): Promise<ChatMessageView> {
  const now = nowUtc();
  const [inserted] = await db.insert(messages).values({
    chatRoomId: opts.roomId,
    senderId: opts.senderId,
    doctorId: opts.recipientRole === "doctor" ? opts.recipientId : opts.senderId,
    content: opts.content,
    timestamp: now,
    createdAt: now,
    updatedAt: now,
  });

  void notifyUser({
    userId: opts.recipientId,
    title: opts.notifyTitle ?? `Message from ${opts.senderName} 💬`,
    message: opts.content.length > 100 ? `${opts.content.slice(0, 97)}…` : opts.content,
    type: "chat",
    link: opts.notifyLink ?? (opts.recipientRole === "doctor" ? "/doctor/chat" : "/(patient)"),
  });

  return {
    id: Number(inserted.insertId),
    senderId: opts.senderId,
    senderName: opts.senderName,
    content: opts.content,
    timestamp: now.toISOString(),
    isMine: true,
  };
}
