"use server";

import { revalidatePath } from "next/cache";
import { and, desc, eq, inArray } from "drizzle-orm";
import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";
import { getCurrentUser } from "@/lib/auth/user";
import { getBusinessScope } from "@/lib/auth/scope";

export type AdminNotifRow = {
  id: number;
  title: string;
  message: string | null;
  type: string | null;
  link: string | null;
  read: boolean | null;
  createdAt: Date;
};

function isAdminTier(role: string): boolean {
  return role === "admin" || role === "manager" || role === "super_admin" || role === "super-admin";
}

/**
 * Notifications addressed to any doctor in the viewer's business or to the viewer themselves.
 */
export async function getAdminNotifications(): Promise<AdminNotifRow[]> {
  const user = await getCurrentUser();
  if (!user || !isAdminTier(user.role)) return [];

  const { doctorIds } = await getBusinessScope();
  const targetIds = Array.from(new Set([...doctorIds, user.id]));
  if (targetIds.length === 0) return [];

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
    .where(inArray(notifications.userId, targetIds))
    .orderBy(desc(notifications.createdAt));

  const seen = new Map<number, AdminNotifRow>();
  for (const row of rows) if (!seen.has(row.id)) seen.set(row.id, row);
  return [...seen.values()];
}

/** Mark one row read. Scoped to the caller's business and user id, so a foreign id no-ops. */
export async function markAdminNotificationRead(id: number): Promise<void> {
  const user = await getCurrentUser();
  if (!user || !isAdminTier(user.role)) return;

  const { doctorIds } = await getBusinessScope();
  const targetIds = Array.from(new Set([...doctorIds, user.id]));
  if (targetIds.length === 0) return;

  await db
    .update(notifications)
    .set({ read: true, updatedAt: new Date() })
    .where(and(eq(notifications.id, id), inArray(notifications.userId, targetIds)));

  revalidatePath("/admin/notifications");
}

/** Mark all notifications read for the admin viewer. */
export async function markAllAdminNotificationsRead(): Promise<void> {
  const user = await getCurrentUser();
  if (!user || !isAdminTier(user.role)) return;

  const { doctorIds } = await getBusinessScope();
  const targetIds = Array.from(new Set([...doctorIds, user.id]));
  if (targetIds.length === 0) return;

  await db
    .update(notifications)
    .set({ read: true, updatedAt: new Date() })
    .where(and(inArray(notifications.userId, targetIds), eq(notifications.read, false)));

  revalidatePath("/admin/notifications");
}

/** Unread count for the shared header bell on the /admin shell. */
export async function getAdminUnreadCount(): Promise<number> {
  const user = await getCurrentUser();
  if (!user || !isAdminTier(user.role)) return 0;

  const { doctorIds } = await getBusinessScope();
  const targetIds = Array.from(new Set([...doctorIds, user.id]));
  if (targetIds.length === 0) return 0;

  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(inArray(notifications.userId, targetIds), eq(notifications.read, false)));
  return rows.length;
}
