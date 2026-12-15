"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, desc, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { notifications } from "@/lib/db/schema";
import { getCurrentUser, hasPermission } from "@/lib/auth/user";
import { resolvePracticeDoctorId } from "@/lib/queries/doctor";

export type NotifState = { error: string | null };

export type NotifRow = {
  id: number;
  title: string;
  message: string | null;
  type: string | null;
  link: string | null;
  read: boolean | null;
  createdAt: Date;
};
async function getDoctorId(): Promise<number | null> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!["doctor", "receptionist"].includes(user.role)) redirect("/login");
  if (!(await hasPermission(user.id, "dashboard"))) return null;
  return resolvePracticeDoctorId(user);
}

/**
 * The dashboard's notifications, newest-first, capped at 50 — with the
 * cursor-page probe (specs/api-platform pagination) built in: one query
 * fetches limit+1 and reports `hasMore`.
 *
 * `cursor` (optional) keys the NEXT page: rows older than the given
 * notification id. Absent — the web dashboard's call — behavior is exactly
 * the historical first page.
 */
/** The shared query body — callers resolve and guard the doctor id. */
async function notificationsForDoctor(
  doctorId: number,
  cursor?: number
): Promise<{ rows: NotifRow[]; hasMore: boolean }> {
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
      cursor
        ? and(eq(notifications.userId, doctorId), lt(notifications.id, cursor))
        : eq(notifications.userId, doctorId)
    )
    .orderBy(desc(notifications.id))
    .limit(51);
  const hasMore = rows.length > 50;
  return { rows: rows.slice(0, 50) as NotifRow[], hasMore };
}

/** Cursor-paged read for the mobile notifications route (specs/api-platform
 * pagination): one query fetches limit+1 and reports `hasMore`. */
export async function getNotificationsPage(
  cursor?: number
): Promise<{ rows: NotifRow[]; hasMore: boolean }> {
  const doctorId = await getDoctorId();
  if (!doctorId) return { rows: [], hasMore: false };
  return notificationsForDoctor(doctorId, cursor);
}

/** The dashboard page's capped list (first page or a cursor page). */
export async function getNotifications(cursor?: number): Promise<NotifRow[]> {
  const doctorId = await getDoctorId();
  if (!doctorId) return [];
  return (await notificationsForDoctor(doctorId, cursor)).rows;
}

export async function markAsRead(notificationId: number): Promise<void> {
  const doctorId = await getDoctorId();
  if (!doctorId) return;
  await db
    .update(notifications)
    .set({ read: true, updatedAt: new Date() })
    .where(and(eq(notifications.id, notificationId), eq(notifications.userId, doctorId)));
  revalidatePath("/doctor/notifications");
}

export async function markAllAsRead(): Promise<void> {
  const doctorId = await getDoctorId();
  if (!doctorId) return;
  await db
    .update(notifications)
    .set({ read: true, updatedAt: new Date() })
    .where(and(eq(notifications.userId, doctorId), eq(notifications.read, false)));
  revalidatePath("/doctor/notifications");
}

export async function getUnreadCount(): Promise<number> {
  const doctorId = await getDoctorId();
  if (!doctorId) return 0;
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(notifications)
    .where(and(eq(notifications.userId, doctorId), eq(notifications.read, false)));
  return Number(row?.count ?? 0);
}