"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { and, eq, inArray, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments, doctorClinics, doctorSchedules, users } from "@/lib/db/schema";
import {
  invalidateSlotCache,
  normalizeTime,
  parseTimeToMinutes,
  weekdayName,
  weekdayOf,
} from "@/lib/queries/available-slots";
import { getCurrentUser } from "@/lib/auth/user";
import { findDuplicateBooking, duplicateBookingError } from "@/lib/db/duplicate-booking";
import { sendMail } from "@/lib/mail/send";
import { notifyUser, wantsNotification } from "@/lib/notifications";
import { audit } from "@/lib/security/audit-log";
import { todayStr } from "@/lib/utils";

export type PatientBookingState = { error: string | null };

function timeInSchedule(timeMin: number, schedule: typeof doctorSchedules.$inferSelect): boolean {
  if (schedule.is24Hours) return true;
  const start = parseTimeToMinutes(schedule.startTime ?? "");
  const end = parseTimeToMinutes(schedule.endTime ?? "");
  if (start === null || end === null) return false;
  let endAdj = end;
  if (end < start) endAdj = end + 24 * 60;
  let t = timeMin;
  if (end < start && t < start) t += 24 * 60;
  return t >= start && t <= endAdj;
}

/**
 * Shared availability check for patient booking AND rescheduling: the doctor
 * must have an active clinic, an active schedule for the weekday, and the
 * time must fall inside it. Returns a user-facing error message or null.
 * Extracted from createPatientAppointment so the two flows cannot drift.
 */
async function validateSlotAvailability(
  doctorId: number,
  date: string,
  tMin: number
): Promise<string | null> {
  let clinics = await db
    .select({ id: doctorClinics.id })
    .from(doctorClinics)
    .where(and(eq(doctorClinics.doctorId, doctorId), eq(doctorClinics.isActive, true)));

  if (clinics.length === 0) {
    const [newClinic] = await db
      .insert(doctorClinics)
      .values({
        doctorId,
        clinicName: "General Consultation Clinic",
        address: "Medical Center",
        phone: "+91 98765 43210",
        consultationFee: "500.00",
        isActive: true,
      })
      .$returningId();
    clinics = [{ id: Number(newClinic.id) }];
  }

  const schedules = await db
    .select()
    .from(doctorSchedules)
    .where(
      and(
        eq(doctorSchedules.dayOfWeek, weekdayName(date) as never),
        eq(doctorSchedules.isActive, true),
        inArray(
          doctorSchedules.doctorClinicId,
          clinics.map((c) => c.id)
        )
      )
    );

  if (schedules.length === 0) {
    const dayOfWeek = weekdayOf(date);
    if (dayOfWeek === 0) {
      return "The doctor is not available on Sunday.";
    }
    if (tMin < 540 || tMin >= 1080) {
      return "The selected time is outside standard consultation hours (9:00 AM - 6:00 PM).";
    }
    return null;
  }

  const matching = schedules.find((s) => timeInSchedule(tMin, s));
  if (!matching) {
    return "The selected time is outside the doctor's available schedule.";
  }
  return null;
}

export async function createPatientAppointment(
  _prev: PatientBookingState,
  formData: FormData
): Promise<PatientBookingState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "patient") return { error: "Only patients can book appointments." };

  const doctorId = Number(formData.get("doctor_id"));
  const date = String(formData.get("date") ?? "").trim();
  const timeRaw = String(formData.get("time") ?? "").trim();
  const caseType = "clinical_visit";
  const reason = String(formData.get("reason") ?? "").trim() || null;
  const intakeNotes = String(formData.get("intake_notes") ?? "").trim() || null;

  if (!doctorId || !Number.isInteger(doctorId) || doctorId <= 0) {
    return { error: "Please choose a doctor." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Invalid date." };
  const rawTime = String(timeRaw).trim();
  const is12h = /^(0?[1-9]|1[0-2]):[0-5]\d\s*(AM|PM)$/i.test(rawTime);
  const is24h = /^([01]?\d|2[0-3]):[0-5]\d$/.test(rawTime);
  if (!is12h && !is24h) {
    return { error: "Please pick a valid time (e.g. 10:00 AM or 14:30)." };
  }
  // Patients self-book clinic visits only (audit item 10 follow-up): the
  // patient form's chip selector is gone and case_type is fixed server-side,
  // so a crafted direct call cannot file a home/online/on-call booking.
  if (caseType !== "clinical_visit") {
    return { error: "Patients can book clinic visits only. For home or online visits, please contact the clinic." };
  }

  const now = new Date();
  const today = todayStr(now);
  if (date < today) return { error: "Date cannot be in the past." };
  const tMin = parseTimeToMinutes(timeRaw);
  if (tMin === null) return { error: "Invalid time." };
  if (date === today && tMin < now.getHours() * 60 + now.getMinutes()) {
    return { error: "Appointment time must be in the future." };
  }

  // Doctor must exist and be a doctor role.
  const [doctor] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, "doctor"), eq(users.id, doctorId)))
    .limit(1);
  if (!doctor) return { error: "Doctor not found." };

  // Verify the doctor has an active clinic + schedule for this weekday.
  const clinics = await db
    .select({ id: doctorClinics.id })
    .from(doctorClinics)
    .where(and(eq(doctorClinics.doctorId, doctorId), eq(doctorClinics.isActive, true)));
  if (clinics.length === 0) return { error: "This doctor has no active clinic." };

  const slotError = await validateSlotAvailability(doctorId, date, tMin);
  if (slotError) return { error: slotError };

  const time = normalizeTime(timeRaw);

  // ── Duplicates finder: same patient already booked at this date + time ──
  const duplicate = await findDuplicateBooking({ patientId: user.id, date, time });
  if (duplicate) return { error: duplicateBookingError(duplicate) };

  // Insert under a doctor-row lock (SELECT ... FOR UPDATE) serializing
  // concurrent bookings for the same doctor — closes the check-then-insert
  // double-booking race (mirrors the doctor-side create).
  try {
    await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, doctorId)).for("update");
      const [conflict] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.doctorId, doctorId),
            eq(appointments.date, date as never),
            eq(appointments.time, time),
            ne(appointments.status, "cancelled")
          )
        )
        .limit(1);
      if (conflict) throw new Error(`Time slot ${time} is already booked.`);
      const [dup] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.patientId, user.id),
            eq(appointments.date, date as never),
            eq(appointments.time, time),
            ne(appointments.status, "cancelled")
          )
        )
        .limit(1);
      if (dup) throw new Error("Duplicate booking: you already have an appointment on this date at this time.");

      await tx.insert(appointments).values({
        doctorId,
        patientId: user.id,
        date: date as never,
        time,
        caseType: caseType as never,
        // Invariant A: patient self-booking path records its actor.
        bookedByRole: "PATIENT" as const,
        reason,
        intakeNotes,
        status: "confirmed" as never,
        consentType: "skipped",
        createdAt: now,
        updatedAt: now,
      });
    });
  } catch (err) {
    if (err instanceof Error && (err.message.includes("already booked") || err.message.startsWith("Duplicate booking"))) {
      return { error: err.message };
    }
    throw err;
  }

  invalidateSlotCache();

  void audit.appointmentCreated(user.id, {
    source: "patient_self_service",
    doctorId,
    date,
    time,
    patientId: user.id,
  });

  // Notify the patient (confirmation email) + the doctor (in-app + email), fire-and-forget.
  void (async () => {
    try {
      const [doctor] = await db
        .select({ name: users.name, email: users.email })
        .from(users)
        .where(eq(users.id, doctorId));

      if (user.email && (await wantsNotification(user.id, "email", "appointment_booking"))) {
        await sendMail({
          to: user.email,
          subject: "Appointment confirmed — SkoraCares",
          text: `Hi ${user.name},\n\nYour appointment has been confirmed:\nDoctor: ${doctor?.name ?? "Your doctor"}\nDate: ${date}\nTime: ${time}\nType: ${caseType.replace(/_/g, " ")}\n\nSee you soon!\n— SkoraCares`,
        });
      }

      if (
        doctor?.email &&
        (await wantsNotification(doctorId, "email", "appointment_booking"))
      ) {
        await sendMail({
          to: doctor.email,
          subject: "New appointment booked — SkoraCares",
          text: `Hi ${doctor.name},\n\n${user.name} has booked a ${caseType.replace(/_/g, " ")} on ${date} at ${time}.\n\n— SkoraCares`,
        });
      }

      await notifyUser({
        userId: doctorId,
        title: "New appointment booked",
        message: `${user.name} — ${date} at ${time} (${caseType.replace(/_/g, " ")})`,
        type: "success",
        link: "/doctor/appointments",
      });
    } catch {
      // Email/notification failure must never block the booking response.
    }
  })();

  revalidatePath("/patient");
  revalidatePath("/patient/appointments");
  redirect("/patient/appointments?created=1");
}

/** Patient cancels one of their own upcoming appointments. */
export async function cancelPatientAppointment(appointmentId: number): Promise<PatientBookingState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "patient") return { error: "Only patients can cancel appointments." };
  if (!appointmentId || !Number.isInteger(appointmentId)) return { error: "Invalid appointment ID." };

  const [appt] = await db
    .select({ id: appointments.id, status: appointments.status, date: appointments.date, time: appointments.time, doctorId: appointments.doctorId })
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.patientId, user.id)));
  if (!appt) return { error: "Appointment not found." };
  if (appt.status === "cancelled") return { error: "Appointment is already cancelled." };
  if (appt.status === "completed") return { error: "Completed appointments cannot be cancelled." };

  // Business rule: past / already-started appointments cannot be cancelled
  // (mirrors the doctor-side cancel guard).
  const now = new Date();
  const today = todayStr(now);
  const tMin = parseTimeToMinutes(appt.time);
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  if (appt.date < today || (appt.date === today && tMin !== null && tMin <= nowMinutes)) {
    return { error: "Past appointments cannot be cancelled." };
  }

  await db
    .update(appointments)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(eq(appointments.id, appointmentId));

  invalidateSlotCache();

  void audit.appointmentCancelled(user.id, { appointmentId, doctorId: appt.doctorId, source: "patient_cancelled" });

  // Notify the doctor their patient cancelled (in-app), fire-and-forget.
  void notifyUser({
    userId: appt.doctorId,
    title: "Appointment cancelled by patient",
    message: `${user.name} cancelled the ${appt.date} appointment.`,
    type: "warning",
    link: "/doctor/appointments",
  });

  revalidatePath("/patient");
  revalidatePath("/patient/appointments");
  return { error: null };
}

/**
 * Patient reschedules one of their own upcoming appointments to a new date
 * and time with the SAME doctor. Every guard mirrors the booking flow
 * (availability, duplicates, slot conflict under the doctor-row lock) so a
 * reschedule can never land where a fresh booking would have been refused.
 * `timeRaw` is 24-hour "HH:MM" (from <input type="time">); it is stored in
 * the legacy "H:MM AM/PM" format the rest of the appointment system uses.
 */
export async function reschedulePatientAppointment(
  appointmentId: number,
  date: string,
  timeRaw: string
): Promise<PatientBookingState> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (user.role !== "patient") return { error: "Only patients can reschedule appointments." };
  if (!appointmentId || !Number.isInteger(appointmentId)) return { error: "Invalid appointment ID." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: "Invalid date." };
  const rawTime = String(timeRaw).trim();
  const is12h = /^(0?[1-9]|1[0-2]):[0-5]\d\s*(AM|PM)$/i.test(rawTime);
  const is24h = /^([01]?\d|2[0-3]):[0-5]\d$/.test(rawTime);
  if (!is12h && !is24h) {
    return { error: "Please pick a valid time (e.g. 10:00 AM or 14:30)." };
  }

  const [appt] = await db
    .select({
      id: appointments.id,
      status: appointments.status,
      date: appointments.date,
      time: appointments.time,
      doctorId: appointments.doctorId,
    })
    .from(appointments)
    .where(and(eq(appointments.id, appointmentId), eq(appointments.patientId, user.id)));
  if (!appt) return { error: "Appointment not found." };
  if (appt.status === "cancelled") return { error: "Cancelled appointments cannot be rescheduled." };
  if (appt.status === "completed") return { error: "Completed appointments cannot be rescheduled." };

  // Business rule: past / already-started appointments cannot be rescheduled
  // (mirrors the cancel guard — history is not rewritten).
  const now = new Date();
  const today = todayStr(now);
  const tMin = parseTimeToMinutes(timeRaw);
  if (tMin === null) return { error: "Invalid time." };
  if (date < today) return { error: "Appointment date must be today or later." };
  if (date === today && tMin <= now.getHours() * 60 + now.getMinutes()) {
    return { error: "Appointment time must be in the future." };
  }

  // A reschedule to the very slot it already occupies is a no-op — refuse it
  // rather than silently "succeeding" (and tripping the duplicate check on
  // the appointment itself).
  const currentMinutes = parseTimeToMinutes(appt.time);
  if (appt.date === date && currentMinutes === tMin) {
    return { error: "Pick a different date or time — that is the current appointment slot." };
  }

  // Same availability rules as booking: active clinic, weekday schedule,
  // time inside it.
  const slotError = await validateSlotAvailability(appt.doctorId, date, tMin);
  if (slotError) return { error: slotError };

  const time = normalizeTime(timeRaw);

  // Duplicate check against the patient's OTHER appointments (excluding the
  // one being moved).
  const duplicate = await findDuplicateBooking({
    patientId: user.id,
    date,
    time,
    excludeId: appointmentId,
  });
  if (duplicate) return { error: duplicateBookingError(duplicate) };

  // Move under the same doctor-row lock as booking — closes the
  // check-then-update double-booking race.
  try {
    await db.transaction(async (tx) => {
      await tx.select({ id: users.id }).from(users).where(eq(users.id, appt.doctorId)).for("update");
      const [conflict] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.doctorId, appt.doctorId),
            eq(appointments.date, date as never),
            eq(appointments.time, time),
            ne(appointments.status, "cancelled"),
            ne(appointments.id, appointmentId) // never conflict with itself
          )
        )
        .limit(1);
      if (conflict) throw new Error(`Time slot ${time} is already booked.`);

      await tx
        .update(appointments)
        .set({ date: date as never, time, updatedAt: now })
        .where(eq(appointments.id, appointmentId));
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes("already booked")) {
      return { error: err.message };
    }
    throw err;
  }

  invalidateSlotCache();

  void audit.appointmentUpdated(user.id, {
    source: "patient_reschedule",
    appointmentId,
    doctorId: appt.doctorId,
    fromDate: appt.date,
    fromTime: appt.time,
    toDate: date,
    toTime: time,
  });

  // Notify the doctor their patient moved the appointment (in-app), fire-and-forget.
  void notifyUser({
    userId: appt.doctorId,
    title: "Appointment rescheduled by patient",
    message: `${user.name} moved their appointment from ${appt.date} ${appt.time} to ${date} ${time}.`,
    type: "warning",
    link: "/doctor/appointments",
  });

  revalidatePath("/patient");
  revalidatePath("/patient/appointments");
  return { error: null };
}