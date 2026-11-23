"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { chatRooms, messages, favorites, userChatSettings, users, clinicDoctors } from "@/lib/db/schema";
import { getCurrentUser, hasPermission, homePathForRole } from "@/lib/auth/user";
import { authRateLimit } from "@/lib/security/rate-limit";
import { isDupKey } from "@/lib/db/dup";
import { resolvePracticeDoctorId } from "@/lib/queries/doctor";

async function getChatRoomId(user: { id: number; role: string; doctorId: number | null }): Promise<number> {
  let anchorDoctorId = user.id;
  if (user.role === "receptionist") {
    anchorDoctorId = user.doctorId ?? user.id;
  } else if (user.role === "admin" || user.role === "manager") {
    const [clinicDoc] = await db
      .select({ doctorId: clinicDoctors.doctorId })
      .from(clinicDoctors)
      .limit(1);
    if (clinicDoc?.doctorId) {
      anchorDoctorId = clinicDoc.doctorId;
    }
  }
  const roomName = `Practice ${anchorDoctorId} Group`;
  const [room] = await db.select().from(chatRooms).where(eq(chatRooms.name, roomName));
  if (room) return Number(room.id);
  try {
    const [created] = await db
      .insert(chatRooms)
      .values({ name: roomName, type: "group", createdAt: new Date(), updatedAt: new Date() });
    return Number(created.insertId);
  } catch (err) {
    // Concurrent creation lost the race — the winner's row exists now.
    if (isDupKey(err)) {
      const [room] = await db.select().from(chatRooms).where(eq(chatRooms.name, roomName));
      if (room) return Number(room.id);
    }
    throw err;
  }
}

async function authedUser() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!["doctor", "receptionist", "admin", "manager"].includes(user.role)) {
    redirect(homePathForRole(user.role));
  }
  return user;
}

/** Chat module requires the chat-view permission (nav already filters it). */
async function requireChatView(user: { id: number; role: string }): Promise<boolean> {
  if (user.role === "admin" || user.role === "manager") return true;
  return hasPermission(user.id, "chat-view");
}

async function requireChatSend(user: { id: number; role: string }): Promise<boolean> {
  if (user.role === "admin" || user.role === "manager") return true;
  return hasPermission(user.id, "chat-send");
}

export type ChatActionResult = { error: string | null };

export async function sendChatMessage(
  _prev: ChatActionResult,
  formData: FormData
): Promise<ChatActionResult> {
  const user = await authedUser();
  if (!(await requireChatSend(user))) return { error: "You don't have permission to send messages." };
  const content = String(formData.get("content") ?? "").trim();
  if (!content) return { error: "Message cannot be empty." };
  if (content.length > 5000) return { error: "Message must be at most 5000 characters." };
  const roomId = await getChatRoomId(user);

  await db.insert(messages).values({
    chatRoomId: roomId,
    senderId: user.id,
    doctorId: resolvePracticeDoctorId(user),
    content,
    timestamp: new Date(),
    createdAt: new Date(),
    updatedAt: new Date(),
  });

  revalidatePath("/doctor/chat");
  return { error: null };
}

/** Polls for messages newer than the last seen id. */
export async function pollChatMessages(sinceId: number) {
  const user = await authedUser();
  if (!(await requireChatView(user))) return [];
  const { allowed } = await authRateLimit.chatPoll(user.id);
  if (!allowed) {
    // Quietly return nothing so the poller just retries next tick.
    return [];
  }
  const roomId = await getChatRoomId(user);
  const rows = await db
    .select({
      id: messages.id,
      content: messages.content,
      senderId: messages.senderId,
      senderName: users.name,
      timestamp: messages.timestamp,
    })
    .from(messages)
    .innerJoin(users, eq(users.id, messages.senderId))
    .where(and(eq(messages.chatRoomId, roomId), isNull(messages.deletedAt), sql`${messages.id} > ${sinceId}`))
    .orderBy(desc(messages.id))
    .limit(50);

  // Include the caller's own favorites so the star state survives polling
  // (mirrors getChatData — without this, polled messages lose isMine/isFavorite
  // and the Delete/Edit buttons never render for them).
  const favRows = await db
    .select({ messageId: favorites.messageId })
    .from(favorites)
    .where(eq(favorites.userId, user.id));
  const favSet = new Set(favRows.map((f) => f.messageId));

  return rows
    .reverse()
    .map((m) => ({
      ...m,
      senderName: m.senderName ?? "Unknown",
      isMine: m.senderId === user.id,
      isFavorite: favSet.has(m.id),
    }));
}

export async function toggleChatFavorite(messageId: number): Promise<boolean> {
  const user = await authedUser();
  if (!(await requireChatView(user))) return false;
  const now = new Date();
  const [existing] = await db
    .select({ id: favorites.id })
    .from(favorites)
    .where(and(eq(favorites.userId, user.id), eq(favorites.messageId, messageId)));

  let nowFavorite: boolean;
  if (existing) {
    await db.delete(favorites).where(eq(favorites.id, existing.id));
    nowFavorite = false;
  } else {
    try {
      await db.insert(favorites).values({
        userId: user.id,
        messageId,
        createdAt: now,
        updatedAt: now,
      });
      nowFavorite = true;
    } catch (err) {
      // Lost a concurrent toggle race on the unique key — treat as favorited.
      if (isDupKey(err)) return true;
      throw err;
    }
  }
  revalidatePath("/doctor/chat");
  return nowFavorite;
}

export async function deleteChatMessage(messageId: number) {
  const user = await authedUser();
  if (!(await requireChatView(user))) return;
  await db
    .update(messages)
    .set({ deletedAt: new Date(), updatedAt: new Date() })
    .where(and(eq(messages.id, messageId), eq(messages.senderId, user.id)));
  revalidatePath("/doctor/chat");
}

export async function toggleChatMute() {
  const user = await authedUser();
  if (!(await requireChatView(user))) return;
  const roomId = await getChatRoomId(user);
  const now = new Date();
  const [existing] = await db
    .select({ id: userChatSettings.id, muted: userChatSettings.muted })
    .from(userChatSettings)
    .where(and(eq(userChatSettings.userId, user.id), eq(userChatSettings.chatRoomId, roomId)));

  if (existing) {
    await db
      .update(userChatSettings)
      .set({ muted: !existing.muted, updatedAt: now })
      .where(eq(userChatSettings.id, existing.id));
  } else {
    try {
      await db.insert(userChatSettings).values({
        userId: user.id,
        chatRoomId: roomId,
        muted: true,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      // Concurrent first-toggle race on the unique key — flip the winner's row.
      if (isDupKey(err)) {
        await db
          .update(userChatSettings)
          .set({ muted: true, updatedAt: now })
          .where(and(eq(userChatSettings.userId, user.id), eq(userChatSettings.chatRoomId, roomId)));
        revalidatePath("/doctor/chat");
        return;
      }
      throw err;
    }
  }
  revalidatePath("/doctor/chat");
}

export async function clearChat() {
  const user = await authedUser();
  if (!(await requireChatView(user))) return;
  const roomId = await getChatRoomId(user);
  const now = new Date();
  const [existing] = await db
    .select({ id: userChatSettings.id })
    .from(userChatSettings)
    .where(and(eq(userChatSettings.userId, user.id), eq(userChatSettings.chatRoomId, roomId)));

  if (existing) {
    await db
      .update(userChatSettings)
      .set({ lastClearedAt: now, updatedAt: now })
      .where(eq(userChatSettings.id, existing.id));
  } else {
    try {
      await db.insert(userChatSettings).values({
        userId: user.id,
        chatRoomId: roomId,
        lastClearedAt: now,
        createdAt: now,
        updatedAt: now,
      });
    } catch (err) {
      // Concurrent first-clear race on the unique key — stamp the winner's row.
      if (isDupKey(err)) {
        await db
          .update(userChatSettings)
          .set({ lastClearedAt: now, updatedAt: now })
          .where(and(eq(userChatSettings.userId, user.id), eq(userChatSettings.chatRoomId, roomId)));
        revalidatePath("/doctor/chat");
        return;
      }
      throw err;
    }
  }
  revalidatePath("/doctor/chat");
}

/** Edit one of your own messages (legacy ChatController@update parity). */
export async function updateChatMessage(messageId: number, content: string) {
  const user = await authedUser();
  if (!(await requireChatSend(user))) return { error: "You don't have permission to edit messages." };
  const text = String(content ?? "").trim();
  if (!text) return { error: "Message cannot be empty." };
  if (text.length > 5000) return { error: "Message must be at most 5000 characters." };
  const [existing] = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.id, messageId), eq(messages.senderId, user.id)));
  if (!existing) return { error: "Message not found." };
  await db
    .update(messages)
    .set({ content: text, updatedAt: new Date() })
    .where(eq(messages.id, messageId));
  revalidatePath("/doctor/chat");
  return { error: null };
}
