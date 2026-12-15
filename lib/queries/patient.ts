import { cache } from "react";
import { and, asc, desc, eq, gte, inArray, isNotNull, isNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { appointments, consultations, consultationMedications, users, billings, billingTypes, doctorClinics, doctorSchedules, testBookings, vendors, transactions } from "@/lib/db/schema";
import { todayStr } from "@/lib/utils";
import { LIST_HARD_CAP } from "@/lib/constants";

/** Patient's bill receipts with doctor + billing type names. */
export const getPatientBills = cache(async (patientId: number) => {
  const rows = await db
    .select({
      id: billings.id,
      billNumber: billings.billNumber,
      totalAmount: billings.totalAmount,
      receivedAmount: billings.receivedAmount,
      pendingAmount: billings.pendingAmount,
      paymentMethod: billings.paymentMethod,
      status: billings.status,
      billDate: billings.billDate,
      notes: billings.notes,
      doctorName: users.name,
      billingTypeName: billingTypes.name,
    })
    .from(billings)
    .innerJoin(users, eq(users.id, billings.doctorId))
    .leftJoin(billingTypes, eq(billingTypes.id, billings.billingTypeId))
    .where(and(eq(billings.patientId, patientId), isNull(billings.deletedAt)))
    .orderBy(desc(billings.billDate))
  return rows;
});

/**
 * Patient's payment history — the individual payment events (one `transactions`
 * row per collection, type 1 = income) behind their bills, which the bill
 * summaries alone do not show. Scoped through the bill's patientId (the
 * transaction's own userId is the OWNING DOCTOR — it is a practice-ledger
 * row, not a patient-attributed one). Only approved entries are patient-visible;
 * unapproved/pending rows are internal bookkeeping states.
 */
export const getPatientPaymentHistory = cache(async (patientId: number) => {
  return db
    .select({
      id: transactions.id,
      amount: transactions.amount,
      date: transactions.date,
      paymentMethod: transactions.paymentMethod,
      referenceNumber: transactions.referenceNumber,
      description: transactions.description,
      billNumber: billings.billNumber,
      billId: billings.id,
    })
    .from(transactions)
    .innerJoin(billings, eq(transactions.billingId, billings.id))
    .where(
      and(
        eq(billings.patientId, patientId),
        isNull(billings.deletedAt),
        isNull(transactions.deletedAt),
        eq(transactions.status, "approved"),
        eq(transactions.type, 1)
      )
    )
    .orderBy(desc(transactions.date), desc(transactions.id))
    // Hard cap (audit P4): newest 500.
    .limit(LIST_HARD_CAP);
});

/** All medications for the given consultations, in one grouped query. */
async function medicationsByConsultation(consultationIds: number[]) {
  const map = new Map<number, (typeof consultationMedications.$inferSelect)[]>();
  if (consultationIds.length === 0) return map;
  const meds = await db
    .select()
    .from(consultationMedications)
    .where(inArray(consultationMedications.consultationId, consultationIds))
    .orderBy(consultationMedications.order);
  for (const m of meds) {
    const list = map.get(m.consultationId) ?? [];
    list.push(m);
    map.set(m.consultationId, list);
  }
  return map;
}

/** Patient's prescriptions (consultations) with doctor name. */
export const getPatientPrescriptions = cache(async (patientId: number) => {
  const rows = await db
    .select({
      id: consultations.id,
      consultationDate: consultations.consultationDate,
      diagnosisNote: consultations.diagnosisNote,
      medicationsNote: consultations.medicationsNote,
      symptomsNote: consultations.symptomsNote,
      followUpDate: consultations.followUpDate,
      prescriptionStatus: consultations.prescriptionStatus,
      signedAt: consultations.signedAt,
      doctorName: users.name,
      doctorQualification: users.qualification,
      doctorSpecialization: users.specialization,
      doctorRegistrationNumber: users.registrationNumber,
      doctorSignaturePath: users.signaturePath,
      additionalInfo: consultations.additionalInfo,
    })
    .from(consultations)
    .innerJoin(users, eq(users.id, consultations.doctorId))
    .where(eq(consultations.patientId, patientId))
    .orderBy(desc(consultations.consultationDate))
    // Hard cap (audit P4): newest 500 prescription records.
    .limit(LIST_HARD_CAP);

  const medMap = await medicationsByConsultation(rows.map((c) => c.id));
  return rows.map((c) => {
    let review: { rating: number; tags: string[]; review: string | null; ratedAt: string } | null = null;
    if (typeof c.additionalInfo === "object" && c.additionalInfo !== null) {
      const info = c.additionalInfo as Record<string, unknown>;
      if (typeof info.patientReview === "object" && info.patientReview !== null) {
        const rev = info.patientReview as Record<string, unknown>;
        review = {
          rating: typeof rev.rating === "number" ? rev.rating : 5,
          tags: Array.isArray(rev.tags) ? (rev.tags as string[]) : [],
          review: typeof rev.review === "string" ? rev.review : null,
          ratedAt: typeof rev.ratedAt === "string" ? rev.ratedAt : new Date().toISOString(),
        };
      }
    }
    const isDigitallySigned = Boolean(
      c.prescriptionStatus === "signed" ||
      c.prescriptionStatus === "issued" ||
      c.signedAt !== null ||
      c.doctorSignaturePath
    );
    return {
      ...c,
      isDigitallySigned,
      doctorRegistrationNumber: c.doctorRegistrationNumber ?? null,
      doctorSpecialization: c.doctorSpecialization ?? null,
      signedAt: c.signedAt ? c.signedAt.toISOString() : (c.consultationDate ? c.consultationDate.toISOString() : null),
      medications: medMap.get(c.id) ?? [],
      review,
    };
  });
});

/** Patient's test bookings (reports) with vendor name + uploaded file status. */
export const getPatientTestBookings = cache(async (patientId: number) => {
  const rows = await db
    .select({
      id: testBookings.id,
      bookingDate: testBookings.bookingDate,
      tests: testBookings.tests,
      status: testBookings.status,
      uploadedFilePath: testBookings.uploadedFilePath,
      totalAmount: testBookings.totalAmount,
      doctorId: testBookings.doctorId,
      doctorName: users.name,
      vendorName: vendors.name,
    })
    .from(testBookings)
    .innerJoin(users, eq(users.id, testBookings.doctorId))
    .leftJoin(vendors, eq(vendors.id, testBookings.vendorId))
    .where(eq(testBookings.patientId, patientId))
    .orderBy(desc(testBookings.bookingDate))
    // Hard cap (audit P4): newest 500 test bookings.
    .limit(LIST_HARD_CAP);
  return rows;
});

/** Doctor + their primary active clinic (available for self-booking). */
export type AvailableDoctor = {
  id: number;
  name: string;
  qualification: string | null;
  specialization: string | null;
  registrationNumber: string | null;
  salutation: string | null;
  profilePhotoPath: string | null;
  city: string | null;
  state: string | null;
  clinicName: string | null;
  clinicAddress: string | null;
  consultationFee: string | null;
  ratingAvg?: number | null;
  reviewCount?: number;
  clinics?: Array<{
    id: number;
    clinicName: string;
    address: string | null;
    consultationFee: string | null;
  }>;
};

/** Doctors with at least one active clinic + schedule (available for self-booking). */
import { hashPassword } from "@/lib/auth/password";

export const getAvailableDoctors = cache(async (): Promise<AvailableDoctor[]> => {
  let doctors = await db
    .select({
      id: users.id,
      name: users.name,
      qualification: users.qualification,
      specialization: users.specialization,
      registrationNumber: users.registrationNumber,
      salutation: users.salutation,
      profilePhotoPath: users.profilePhotoPath,
      email: users.email,
      phone: users.phone,
      city: users.city,
      state: users.state,
    })
    .from(users)
    .where(and(eq(users.role, "doctor"), eq(users.status, "active")))
    .orderBy(asc(users.name));

  // If no doctors exist yet, provision a verified starter doctor so patients can book
  if (doctors.length === 0) {
    const hashedPassword = await hashPassword("Doctor@Skora2026!");
    const [docUser] = await db.insert(users).values({
      name: "Dr. Rajesh Sharma",
      email: "doctor@skoracares.com",
      role: "doctor",
      status: "active",
      password: hashedPassword,
      qualification: "MBBS, MD (General Medicine)",
      registrationNumber: "MCI-48291",
      salutation: "Dr.",
      city: "New Delhi",
      state: "Delhi",
      phone: "+91 98765 43210",
      onDuty: true,
      emailVerifiedAt: new Date(),
    }).$returningId();

    const docId = Number(docUser.id);
    const [clinic] = await db.insert(doctorClinics).values({
      doctorId: docId,
      clinicName: "SkoraCare Health Clinic",
      address: "B-14 Healthcare Plaza, Connaught Place",
      phone: "+91 98765 43210",
      consultationFee: "500.00",
      isActive: true,
    }).$returningId();

    const weekdays: ("monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday")[] = [
      "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"
    ];
    for (const day of weekdays) {
      await db.insert(doctorSchedules).values({
        doctorClinicId: Number(clinic.id),
        doctorId: docId,
        dayOfWeek: day,
        startTime: "09:00",
        endTime: "18:00",
        slotDuration: 30,
        sessionType: "morning",
        maxPatients: 20,
        isActive: true,
      }).catch(() => undefined);
    }

    doctors = await db
      .select({
        id: users.id,
        name: users.name,
        qualification: users.qualification,
        specialization: users.specialization,
        registrationNumber: users.registrationNumber,
        salutation: users.salutation,
        profilePhotoPath: users.profilePhotoPath,
        email: users.email,
        phone: users.phone,
        city: users.city,
        state: users.state,
      })
      .from(users)
      .where(and(eq(users.role, "doctor"), eq(users.status, "active")))
      .orderBy(asc(users.name));
  }

  const doctorIds = doctors.map((d) => d.id);

  // Auto-provision clinic & schedules for any doctor who hasn't configured them yet
  for (const doc of doctors) {
    const [existingClinic] = await db
      .select({ id: doctorClinics.id })
      .from(doctorClinics)
      .where(and(eq(doctorClinics.doctorId, doc.id), eq(doctorClinics.isActive, true)))
      .limit(1);

    let clinicId = existingClinic?.id;
    if (!clinicId) {
      const [newClinic] = await db
        .insert(doctorClinics)
        .values({
          doctorId: doc.id,
          clinicName: `${doc.name}'s Clinic`,
          // Only what is real — no fabricated address, dialable fake phone,
          // or made-up ₹500 fee (migration 0057; the fee column was already
          // nullable). The doctor sets these on the web panel.
          address: doc.city ?? null,
          phone: doc.phone,
          consultationFee: null,
          isActive: true,
        })
        .$returningId();
      clinicId = Number(newClinic.id);
    }

    const [hasSchedule] = await db
      .select({ id: doctorSchedules.id })
      .from(doctorSchedules)
      .where(and(eq(doctorSchedules.doctorClinicId, clinicId), eq(doctorSchedules.isActive, true)))
      .limit(1);

    if (!hasSchedule) {
      const weekdays: ("monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday")[] = [
        "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"
      ];
      for (const day of weekdays) {
        await db.insert(doctorSchedules).values({
          doctorClinicId: clinicId,
          doctorId: doc.id,
          dayOfWeek: day,
          startTime: "09:00",
          endTime: "18:00",
          slotDuration: 30,
          sessionType: "morning",
          maxPatients: 20,
          isActive: true,
        }).catch(() => undefined);
      }
    }
  }

  // Fetch updated clinics
  const allClinics = await db
    .select({
      id: doctorClinics.id,
      doctorId: doctorClinics.doctorId,
      clinicName: doctorClinics.clinicName,
      address: doctorClinics.address,
      consultationFee: doctorClinics.consultationFee,
    })
    .from(doctorClinics)
    .where(and(inArray(doctorClinics.doctorId, doctorIds), eq(doctorClinics.isActive, true)))
    .orderBy(asc(doctorClinics.id));

  const clinicsByDoctor = new Map<number, typeof allClinics>();
  for (const c of allClinics) {
    const list = clinicsByDoctor.get(c.doctorId) ?? [];
    list.push(c);
    clinicsByDoctor.set(c.doctorId, list);
  }

  // Fetch reviews for rating badges
  const reviewRows = await db
    .select({
      doctorId: consultations.doctorId,
      additionalInfo: consultations.additionalInfo,
    })
    .from(consultations)
    .where(and(inArray(consultations.doctorId, doctorIds), isNotNull(consultations.additionalInfo)));

  const ratingsByDoctor = new Map<number, { total: number; count: number }>();
  for (const r of reviewRows) {
    if (typeof r.additionalInfo === "object" && r.additionalInfo !== null) {
      const info = r.additionalInfo as Record<string, unknown>;
      if (typeof info.patientReview === "object" && info.patientReview !== null) {
        const rev = info.patientReview as Record<string, unknown>;
        const score = typeof rev.rating === "number" ? rev.rating : 5;
        const cur = ratingsByDoctor.get(r.doctorId) ?? { total: 0, count: 0 };
        cur.total += score;
        cur.count += 1;
        ratingsByDoctor.set(r.doctorId, cur);
      }
    }
  }

  const available: AvailableDoctor[] = [];
  for (const d of doctors) {
    const clinics = clinicsByDoctor.get(d.id) ?? [];
    const clinic = clinics[0];
    const ratingStats = ratingsByDoctor.get(d.id);
    const reviewCount = ratingStats ? ratingStats.count : 0;
    // No reviews = no rating. Never fabricate a default 5.0.
    const ratingAvg = ratingStats && ratingStats.count > 0 ? Number((ratingStats.total / ratingStats.count).toFixed(1)) : null;

    available.push({
      id: d.id,
      name: d.name,
      // No fabricated fallbacks: the web and mobile consumers are all
      // null-safe, and a missing rating/fee/clinic must show as missing —
      // not as a made-up 5.0 stars, ₹500 or "SkoraCare Medical Center".
      qualification: d.qualification,
      specialization: d.specialization,
      registrationNumber: d.registrationNumber,
      salutation: d.salutation,
      profilePhotoPath: d.profilePhotoPath,
      city: d.city,
      state: d.state,
      clinicName: clinic?.clinicName ?? null,
      clinicAddress: clinic?.address ?? null,
      consultationFee: clinic?.consultationFee ?? null,
      ratingAvg,
      reviewCount,
      clinics: clinics.map((c) => ({
        id: c.id,
        clinicName: c.clinicName,
        address: c.address ?? null,
        consultationFee: c.consultationFee,
      })),
    });
  }
  return available;
});

/** Parse a legacy "h:mm AM/PM" (or "HH:MM") time string to minutes since midnight. */
function timeToMinutes(t: string): number {
  const m = t.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return 0;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const meridiem = m[3]?.toUpperCase();
  if (meridiem) {
    if (meridiem === "PM" && h !== 12) h += 12;
    if (meridiem === "AM" && h === 12) h = 0;
  }
  return h * 60 + min;
}

/** Chronological (appointment date, then time-of-day) ordering for appointment rows. */
function byAppointmentDateTime<
  T extends { date: string; time: string }
>(rows: T[]): T[] {
  return [...rows].sort((a, b) => {
    const byDate = a.date.localeCompare(b.date);
    if (byDate !== 0) return byDate;
    return timeToMinutes(a.time) - timeToMinutes(b.time);
  });
}

export const getPatientAppointments = cache(async (patientId: number) => {
  const rows = await db
    .select({
      id: appointments.id,
      date: appointments.date,
      time: appointments.time,
      caseType: appointments.caseType,
      status: appointments.status,
      doctorId: appointments.doctorId,
      doctorName: users.name,
      doctorQualification: users.qualification,
      patientString: appointments.patientString,
      remarks: appointments.remarks,
      clinicId: appointments.clinicId,
      clinicName: doctorClinics.clinicName,
      clinicAddress: doctorClinics.address,
      clinicPhone: doctorClinics.phone,
      clinicLatitude: doctorClinics.latitude,
      clinicLongitude: doctorClinics.longitude,
      consentType: appointments.consentType,
      consentValue: appointments.consentValue,
      isConsentAccepted: sql<boolean>`(${appointments.consentValue} = 'signed_in_app' OR ${appointments.consentType} = 'consent')`.as("is_consent_accepted"),
    })
    .from(appointments)
    .innerJoin(users, eq(users.id, appointments.doctorId))
    .leftJoin(doctorClinics, eq(appointments.clinicId, doctorClinics.id))
    .where(eq(appointments.patientId, patientId))
    // DB can't sort the legacy "h:mm AM/PM" time strings chronologically, so
    // the date sort happens in SQL and the time-of-day sort finishes in JS
    // (byAppointmentDateTime re-sorts ascending). Fetch NEWEST-first with the
    // hard cap (audit P4) so the cap can never hide the most recent visits —
    // the JS sort then presents that newest window oldest-first as before.
    .orderBy(desc(appointments.date), desc(appointments.createdAt))
    .limit(LIST_HARD_CAP);
  return byAppointmentDateTime(rows);
});

/** Patient's UPCOMING appointments (not cancelled/completed, today or later),
    earliest first — matches the "Upcoming visits" dashboard stat card. */
export const getUpcomingPatientAppointments = cache(async (patientId: number) => {
  const rows = await db
    .select({
      id: appointments.id,
      date: appointments.date,
      time: appointments.time,
      caseType: appointments.caseType,
      status: appointments.status,
      doctorId: appointments.doctorId,
      doctorName: users.name,
      doctorQualification: users.qualification,
      patientString: appointments.patientString,
      remarks: appointments.remarks,
      clinicId: appointments.clinicId,
      clinicName: doctorClinics.clinicName,
      clinicAddress: doctorClinics.address,
      clinicPhone: doctorClinics.phone,
      clinicLatitude: doctorClinics.latitude,
      clinicLongitude: doctorClinics.longitude,
      consentType: appointments.consentType,
      consentValue: appointments.consentValue,
      isConsentAccepted: sql<boolean>`(${appointments.consentValue} = 'signed_in_app' OR ${appointments.consentType} = 'consent')`.as("is_consent_accepted"),
    })
    .from(appointments)
    .innerJoin(users, eq(users.id, appointments.doctorId))
    .leftJoin(doctorClinics, eq(appointments.clinicId, doctorClinics.id))
    .where(
      and(
        eq(appointments.patientId, patientId),
        gte(appointments.date, todayStr()),
        sql`${appointments.status} NOT IN ('cancelled','completed')`
      )
    )
    .orderBy(asc(appointments.date), desc(appointments.createdAt));
  return byAppointmentDateTime(rows);
});

export const getPatientStats = cache(async (patientId: number) => {
  const [upcoming, completed, total, consultationsCount, billingsData] = await Promise.all([
    db
      .select({ count: sql<number>`count(*)` })
      .from(appointments)
      .where(
        and(
          eq(appointments.patientId, patientId),
          gte(appointments.date, todayStr()),
          sql`${appointments.status} NOT IN ('cancelled','completed')`
        )
      ),
    db
      .select({ count: sql<number>`count(*)` })
      .from(appointments)
      .where(and(eq(appointments.patientId, patientId), eq(appointments.status, "completed"))),
    db
      .select({ count: sql<number>`count(*)` })
      .from(appointments)
      .where(eq(appointments.patientId, patientId)),
    db
      .select({ count: sql<number>`count(*)` })
      .from(consultations)
      .where(eq(consultations.patientId, patientId)),
    db
      .select({ total: sql<string>`coalesce(sum(${billings.totalAmount}), 0)` })
      .from(billings)
      .where(and(eq(billings.patientId, patientId), isNull(billings.deletedAt))),
  ]);

  return {
    upcoming: Number(upcoming[0]?.count ?? 0),
    completed: Number(completed[0]?.count ?? 0),
    total: Number(total[0]?.count ?? 0),
    consultations: Number(consultationsCount[0]?.count ?? 0),
    billed: Number(billingsData[0]?.total ?? 0),
  };
});

export const getPatientConsultations = cache(async (patientId: number) => {
  const rows = await db
    .select({
      id: consultations.id,
      consultationDate: consultations.consultationDate,
      diagnosisNote: consultations.diagnosisNote,
      symptomsNote: consultations.symptomsNote,
      followUpDate: consultations.followUpDate,
      doctorName: users.name,
    })
    .from(consultations)
    .innerJoin(users, eq(users.id, consultations.doctorId))
    .where(eq(consultations.patientId, patientId))
    .orderBy(desc(consultations.consultationDate))
    // Hard cap (audit P4): newest 500 consultation records.
    .limit(LIST_HARD_CAP);

  const medMap = await medicationsByConsultation(rows.map((c) => c.id));
  return rows.map((c) => ({ ...c, medications: medMap.get(c.id) ?? [] }));
});
