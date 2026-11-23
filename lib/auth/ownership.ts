import { and, eq, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  users,
  appointments,
  consultations,
  testBookings,
  supportTickets,
} from "@/lib/db/schema";

/**
 * Verify that a patient belongs to the given doctor.
 *
 * Checks direct registration (reference_role_id) or clinical engagement
 * (appointments, consultations, test bookings).
 */
export async function ensurePatientOfDoctor(
  doctorId: number,
  patientId: number
): Promise<boolean> {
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
  return !!patient;
}

/**
 * Verify that an appointment belongs to the given doctor.
 */
export async function ensureAppointmentOfDoctor(
  appointmentId: number,
  doctorId: number
): Promise<boolean> {
  const [appt] = await db
    .select({ id: appointments.id })
    .from(appointments)
    .where(
      and(eq(appointments.id, appointmentId), eq(appointments.doctorId, doctorId))
    );
  return !!appt;
}

/**
 * Verify that a support ticket belongs to the given user.
 */
export async function ensureTicketOwner(
  ticketId: number,
  userId: number
): Promise<boolean> {
  const [ticket] = await db
    .select({ id: supportTickets.id })
    .from(supportTickets)
    .where(
      and(eq(supportTickets.id, ticketId), eq(supportTickets.userId, userId))
    );
  return !!ticket;
}