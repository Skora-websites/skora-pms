import { cache } from "react";
import { and, asc, desc, eq, inArray, lt, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  users,
  doctorClinics,
  clinicDoctors,
  appointments,
  billings,
  auditLogs,
  blogs,
  categories,
  supportTickets,
  supportVideos,
  landingSections,
  landingItems,
} from "@/lib/db/schema";


/**
 * Sub-list data for the Manage doctors cards: every clinic the listed
 * doctors OWN or are a MEMBER of, grouped per doctor. The owner relation
 * wins over a duplicate membership row (the owner holds a member row too,
 * migration 0004).
 */
export type DoctorClinicLink = {
  clinicId: number;
  clinicName: string;
  relation: "owner" | "member";
  isActive: boolean | null;
};

export async function getClinicsForDoctors(doctorIds: number[]): Promise<Map<number, DoctorClinicLink[]>> {
  const ids = doctorIds.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return new Map();
  const [owned, memberships] = await Promise.all([
    db
      .select({
        doctorId: doctorClinics.doctorId,
        clinicId: doctorClinics.id,
        clinicName: doctorClinics.clinicName,
        isActive: doctorClinics.isActive,
      })
      .from(doctorClinics)
      .where(inArray(doctorClinics.doctorId, ids)),
    db
      .select({
        doctorId: clinicDoctors.doctorId,
        clinicId: clinicDoctors.clinicId,
        clinicName: doctorClinics.clinicName,
        isActive: clinicDoctors.isActive,
      })
      .from(clinicDoctors)
      .innerJoin(doctorClinics, eq(doctorClinics.id, clinicDoctors.clinicId))
      .where(inArray(clinicDoctors.doctorId, ids)),
  ]);

  const map = new Map<number, DoctorClinicLink[]>() ;
  const seen = new Set<string>();
  const push = (doctorId: number, link: DoctorClinicLink) => {
    const key = `${doctorId}:${link.clinicId}`;
    if (seen.has(key)) return;
    seen.add(key);
    const list = map.get(doctorId) ?? [];
    list.push(link);
    map.set(doctorId, list);
  };
  for (const r of owned) push(r.doctorId, { clinicId: r.clinicId, clinicName: r.clinicName, relation: "owner", isActive: r.isActive });
  for (const r of memberships) push(r.doctorId, { clinicId: r.clinicId, clinicName: r.clinicName, relation: "member", isActive: r.isActive });
  return map;
}

/**
 * Sub-list data for the Manage clinics cards: the doctor members of the
 * listed clinics (the clinic OWNER comes from the clinic row itself and is
 * rendered separately by the panel).
 */
export type ClinicDoctorLink = {
  clinicId: number;
  doctorId: number;
  doctorName: string;
  specialization: string | null;
  isActive: boolean | null;
};

export async function getDoctorsForClinics(clinicIds: number[]): Promise<Map<number, ClinicDoctorLink[]>> {
  const ids = clinicIds.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return new Map();
  const members = await db
    .select({
      clinicId: clinicDoctors.clinicId,
      doctorId: users.id,
      doctorName: users.name,
      specialization: users.specialization,
      isActive: clinicDoctors.isActive,
    })
    .from(clinicDoctors)
    .innerJoin(users, eq(users.id, clinicDoctors.doctorId))
    .where(inArray(clinicDoctors.clinicId, ids));
  const map = new Map<number, ClinicDoctorLink[]>();
  for (const r of members) {
    const list = map.get(r.clinicId) ?? [];
    list.push({ clinicId: r.clinicId, doctorId: r.doctorId, doctorName: r.doctorName, specialization: r.specialization, isActive: r.isActive });
    map.set(r.clinicId, list);
  }
  return map;
}

/**
 * Detail sub-lists for one doctor's page: their most recent appointments
 * (patient name joined) and their registered patients. Patients anchor to a
 * doctor through the reference_role_id semantic (doctor_id OR
 * reference_role_id), same rule the business registrations list uses.
 */
export const getDoctorDetailExtras = cache(async (doctorId: number) => {
  const [appts, patients] = await Promise.all([
    db
      .select({
        id: appointments.id,
        patientName: users.name,
        patientPhone: users.phone,
        date: appointments.date,
        time: appointments.time,
        status: appointments.status,
        caseType: appointments.caseType,
        clinicName: doctorClinics.clinicName,
      })
      .from(appointments)
      .leftJoin(users, eq(users.id, appointments.patientId))
      .leftJoin(doctorClinics, eq(doctorClinics.id, appointments.clinicId))
      .where(eq(appointments.doctorId, doctorId))
      .orderBy(desc(appointments.date), desc(appointments.time))
      .limit(10),
    db
      .select({
        id: users.id,
        name: users.name,
        phone: users.phone,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(
        and(
          eq(users.role, "patient"),
          sql`(${users.doctorId} = ${doctorId} OR ${users.referenceRoleId} = ${doctorId})`
        )
      )
      .orderBy(desc(users.createdAt))
      .limit(10),
  ]);
  return { appointments: appts, patients };
});

/**
 * Detail sub-lists for the Manage clinics cards: the most recent appointments
 * per clinic, capped per clinic after a single bulk fetch (latest 100 across
 * the listed clinics, then grouped and truncated in JS — no per-row fan-out).
 */
export async function getRecentAppointmentsForClinics(clinicIds: number[]): Promise<Map<number, { patientName: string | null; date: string; time: string; status: string }[]>> {
  const ids = clinicIds.filter((id) => Number.isInteger(id) && id > 0);
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      clinicId: appointments.clinicId,
      patientName: users.name,
      date: appointments.date,
      time: appointments.time,
      status: appointments.status,
    })
    .from(appointments)
    .leftJoin(users, eq(users.id, appointments.patientId))
    .where(inArray(appointments.clinicId, ids))
    .orderBy(desc(appointments.date), desc(appointments.time))
    .limit(100);
  const map = new Map<number, { patientName: string | null; date: string; time: string; status: string }[]>();
  for (const r of rows) {
    if (r.clinicId === null) continue;
    const list = map.get(r.clinicId) ?? [];
    if (list.length >= 5) continue;
    list.push({ patientName: r.patientName, date: r.date, time: r.time, status: r.status });
    map.set(r.clinicId, list);
  }
  return map;
}

export const getSuperAdminStats = cache(async () => {
  const [doctors, patients, staff, clinics, blogsCount, openTickets] =
    await Promise.all([
      db.select({ count: sql<number>`count(*)` }).from(users).where(eq(users.role, "doctor")),
      db.select({ count: sql<number>`count(*)` }).from(users).where(eq(users.role, "patient")),
      db
        .select({ count: sql<number>`count(*)` })
        .from(users)
        .where(sql`${users.role} IN ('receptionist','admin')`),
      db.select({ count: sql<number>`count(*)` }).from(doctorClinics),
      db.select({ count: sql<number>`count(*)` }).from(blogs),
      db.select({ count: sql<number>`count(*)` }).from(supportTickets).where(eq(supportTickets.status, "open")),
    ]);

  return {
    doctors: Number(doctors[0]?.count ?? 0),
    patients: Number(patients[0]?.count ?? 0),
    staff: Number(staff[0]?.count ?? 0),
    clinics: Number(clinics[0]?.count ?? 0),
    blogs: Number(blogsCount[0]?.count ?? 0),
    openTickets: Number(openTickets[0]?.count ?? 0),
    monthlyRevenue: 0,
  };
});

/**
 * Monthly signups for a role, aggregated IN SQL (audit P2).
 *
 * The previous implementations pulled EVERY user row of the role into JS and
 * bucketed there — an unbounded scan whose cost grew linearly with total
 * users on every super-admin dashboard load. DATE_FORMAT groups server-side
 * and the WHERE clause bounds the window, so the query returns ≤ `months`
 * rows regardless of table size. Month labels are still produced here so
 * missing months render as 0 exactly as before; the return shape is
 * unchanged for callers.
 */
async function growthByMonth(
  role: "doctor" | "patient",
  months: number
): Promise<{ label: string; count: number }[]> {
  const n = Number.isInteger(months) && months > 0 ? Math.min(months, 24) : 6;
  const rows = await db
    .select({
      month: sql<string>`DATE_FORMAT(${users.createdAt}, '%Y-%m')`,
      count: sql<number>`count(*)`,
    })
    .from(users)
    .where(
      and(
        eq(users.role, role),
        sql`${users.createdAt} >= DATE_FORMAT(DATE_SUB(CURDATE(), INTERVAL ${n - 1} MONTH), '%Y-%m-01')`
      )
    )
    .groupBy(sql`DATE_FORMAT(${users.createdAt}, '%Y-%m')`);

  const byMonth = new Map(rows.map((r) => [String(r.month), Number(r.count)]));
  const out: { label: string; count: number }[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(1);
    d.setMonth(d.getMonth() - i);
    const label = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    out.push({ label, count: byMonth.get(label) ?? 0 });
  }
  return out;
}

/** Doctor registrations per month for the last N months. */
export const getDoctorGrowth = cache(async (months = 6) => growthByMonth("doctor", months));

/** Patient registrations per month for the last N months. */
export const getPatientGrowth = cache(async (months = 6) => growthByMonth("patient", months));

/** Top clinics by total billed amount (non-deleted bills). */
export const getTopClinics = cache(async (limit = 5) => {
  const rows = await db
    .select({
      clinicId: doctorClinics.id,
      clinicName: doctorClinics.clinicName,
      doctorName: users.name,
      total: sql<string>`coalesce(sum(${billings.receivedAmount}), 0)`,
      count: sql<number>`count(*)`,
    })
    .from(billings)
    .innerJoin(users, eq(users.id, billings.doctorId))
    .innerJoin(doctorClinics, eq(doctorClinics.doctorId, billings.doctorId))
    .where(and(eq(billings.deletedAt, sql`NULL`), eq(doctorClinics.isActive, true)))
    .groupBy(doctorClinics.id, doctorClinics.clinicName, users.name)
    .orderBy(desc(sql`sum(${billings.receivedAmount})`))
    .limit(limit);
  return rows.map((r) => ({
    clinicId: r.clinicId,
    clinicName: r.clinicName,
    doctorName: r.doctorName,
    total: Number(r.total ?? 0),
    count: Number(r.count ?? 0),
  }));
});

/** Recent support tickets with user names. */
export const getRecentTickets = cache(async (limit = 5) => {
  const rows = await db
    .select({
      id: supportTickets.id,
      subject: supportTickets.subject,
      status: supportTickets.status,
      createdAt: supportTickets.createdAt,
      userName: users.name,
    })
    .from(supportTickets)
    .innerJoin(users, eq(users.id, supportTickets.userId))
    .where(eq(supportTickets.deletedAt, sql`NULL`))
    .orderBy(desc(supportTickets.createdAt))
    .limit(limit);
  return rows;
});

/**
 * Audit log entries (paginated).
 *
 * Two paging modes (specs/api-platform pagination): the web page's offset
 * form (`limit`/`offset`, unchanged) and — for API consumers — the keyset
 * cursor form (`cursor` = last seen audit row id; rows older than it). The
 * cursor seek is bounded and stable under inserts, where an offset page
 * would shift. The two modes are exclusive; `cursor` wins when both arrive.
 */
export const getAuditLogs = cache(
  async (opts: {
    limit?: number;
    offset?: number;
    action?: string;
    /** Keyset cursor: return rows with id < cursor (additive; offset unused). */
    cursor?: number;
  } = {}) => {
    const limit = opts.limit ?? 50;
    const offset = opts.offset ?? 0;
    const rows = await db
      .select({
        id: auditLogs.id,
        action: auditLogs.action,
        ipAddress: auditLogs.ipAddress,
        metadata: auditLogs.metadata,
        createdAt: auditLogs.createdAt,
        userName: users.name,
      })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.userId))
      .where(
        and(
          opts.action ? eq(auditLogs.action, opts.action) : undefined,
          opts.cursor ? lt(auditLogs.id, opts.cursor) : undefined
        )
      )
      .orderBy(desc(auditLogs.id))
      .limit(limit)
      .offset(opts.cursor ? 0 : offset);
    return rows;
  }
);

/** Distinct audit actions for the filter dropdown. */
export const getAuditActions = cache(async () => {
  const rows = await db
    .select({ action: auditLogs.action })
    .from(auditLogs)
    .groupBy(auditLogs.action)
    .orderBy(asc(auditLogs.action));
  return rows.map((r) => r.action);
});

export const getDoctors = cache(async (search?: string) => {
  const like = `%${search ?? ""}%`;
  return db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      qualification: users.qualification,
      registrationNumber: users.registrationNumber,
      status: users.status,
      createdAt: users.createdAt,
      trialEndsAt: users.trialEndsAt,
    })
    .from(users)
    .where(
      search
        ? sql`${users.role} = 'doctor' AND (${users.name} LIKE ${like} OR ${users.email} LIKE ${like} OR ${users.phone} LIKE ${like})`
        : eq(users.role, "doctor")
    )
    .orderBy(desc(users.createdAt));
});

/** Single doctor + their clinics + recent appointments for the detail page. */
export const getDoctorDetails = cache(async (doctorId: number) => {
  const [doctor] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      qualification: users.qualification,
      registrationNumber: users.registrationNumber,
      status: users.status,
      createdAt: users.createdAt,
      trialEndsAt: users.trialEndsAt,
    })
    .from(users)
    .where(and(eq(users.id, doctorId), eq(users.role, "doctor")))
    .limit(1);
  if (!doctor) return null;

  const clinics = await db
    .select({
      id: doctorClinics.id,
      clinicName: doctorClinics.clinicName,
      address: doctorClinics.address,
      phone: doctorClinics.phone,
      consultationFee: doctorClinics.consultationFee,
      isActive: doctorClinics.isActive,
    })
    .from(doctorClinics)
    .where(eq(doctorClinics.doctorId, doctorId))
    .orderBy(desc(doctorClinics.isActive));

  return { doctor, clinics };
});

export const getClinics = cache(async () => {
  return db
    .select({
      id: doctorClinics.id,
      doctorId: doctorClinics.doctorId,
      clinicName: doctorClinics.clinicName,
      address: doctorClinics.address,
      phone: doctorClinics.phone,
      consultationFee: doctorClinics.consultationFee,
      isActive: doctorClinics.isActive,
      clinicLogo: doctorClinics.clinicLogo,
      createdAt: doctorClinics.createdAt,
      doctorName: users.name,
    })
    .from(doctorClinics)
    .innerJoin(users, eq(users.id, doctorClinics.doctorId))
    .orderBy(desc(doctorClinics.createdAt));
});

export const getUsers = cache(async (role?: string, search?: string, opts: { limit?: number; offset?: number } = {}) => {
  const like = search ? `%${search}%` : null;
  const where = sql`${users.id} > 0${
    role && role !== "all" ? sql` AND ${users.role} = ${role}` : sql``
  }${
    like ? sql` AND (${users.name} LIKE ${like} OR ${users.email} LIKE ${like} OR ${users.phone} LIKE ${like})` : sql``
  }`;
  const rows = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      phone: users.phone,
      role: users.role,
      status: users.status,
      doctorId: users.doctorId,
      trialEndsAt: users.trialEndsAt,
      createdAt: users.createdAt,
    })
    .from(users)
    .where(where)
    .orderBy(desc(users.createdAt))
    .limit(opts.limit ?? 1000)
    .offset(opts.offset ?? 0);
  return rows;
});

/** Count of users matching a role + search (for pagination). */
export const getUsersCount = cache(async (role?: string, search?: string) => {
  const like = search ? `%${search}%` : null;
  const where = sql`${users.id} > 0${
    role && role !== "all" ? sql` AND ${users.role} = ${role}` : sql``
  }${
    like ? sql` AND (${users.name} LIKE ${like} OR ${users.email} LIKE ${like} OR ${users.phone} LIKE ${like})` : sql``
  }`;
  const [row] = await db
    .select({ count: sql<number>`count(*)` })
    .from(users)
    .where(where);
  return Number(row?.count ?? 0);
});

// ── Categories / Blogs ──────────────────────────────────────────────────────

export const getCategoriesWithCounts = cache(async () => {
  const cats = await db.select().from(categories).orderBy(asc(categories.name));
  const counts = await db
    .select({ categoryId: blogs.categoryId, count: sql<number>`count(*)` })
    .from(blogs)
    .groupBy(blogs.categoryId);
  const map = new Map(counts.map((c) => [c.categoryId, Number(c.count)]));
  return cats.map((c) => ({ id: c.id, name: c.name, slug: c.slug, blogCount: map.get(c.id) ?? 0 }));
});

export const getAllBlogs = cache(async () => {
  return db
    .select({
      id: blogs.id,
      title: blogs.title,
      slug: blogs.slug,
      shortcontent: blogs.shortcontent,
      content: blogs.content,
      image: blogs.image,
      status: blogs.status,
      publishAt: blogs.publishAt,
      createdAt: blogs.createdAt,
      categoryId: blogs.categoryId,
      categoryName: categories.name,
    })
    .from(blogs)
    .leftJoin(categories, eq(categories.id, blogs.categoryId))
    .orderBy(desc(blogs.createdAt));
});

// ── Support videos ──────────────────────────────────────────────────────────

export const getSupportVideos = cache(async () => {
  return db.select().from(supportVideos).orderBy(desc(supportVideos.createdAt));
});

// ── Landing CMS (all sections + items, including inactive) ──────────────────

export const getLandingSectionsAdmin = cache(async () => {
  const sections = await db.select().from(landingSections).orderBy(asc(landingSections.id));
  const items = await db
    .select()
    .from(landingItems)
    .orderBy(asc(landingItems.order), asc(landingItems.id));
  const byKey = new Map<string, typeof items>();
  for (const item of items) {
    const list = byKey.get(item.sectionKey) ?? [];
    list.push(item);
    byKey.set(item.sectionKey, list);
  }
  return sections.map((s) => ({ ...s, items: byKey.get(s.key) ?? [] }));
});

// ── Form options ────────────────────────────────────────────────────────────

export const getDoctorOptions = cache(async () => {
  return db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.role, "doctor"))
    .orderBy(asc(users.name));
});


