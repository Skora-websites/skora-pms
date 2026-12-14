import { and, eq, inArray, ne } from "drizzle-orm";
import { db, schema } from "@/lib/db";
import { getHolidays, isHolidayOn } from "@/lib/integrations/public-apis";
import { HOLIDAY_STATE_DEFAULT, PUBLIC_API_HOLIDAY_ENABLED } from "@/lib/config";
import { istMinutesNow, todayStr } from "@/lib/utils";

export type AvailableSlots = {
  /** Free 30-minute slots, chronologically sorted ("9:00 AM" … "5:00 PM"). */
  slots: string[];
  /** Non-blocking explanation when there are no slots (e.g. a day off). */
  message: string | null;
  /** Advisory only — booking stays allowed, including for emergencies. */
  holiday: { name: string; source: string } | null;
};

/** One slot on the full board a patient sees (patient dashboard audit §4.3):
 *  every schedule slot with its availability, so booked/past slots render
 *  visibly disabled instead of silently disappearing. */
export type SlotCell = {
  time: string;
  available: boolean;
  /** Why the slot cannot be booked — shown as a tooltip on the disabled chip. */
  reason: "booked" | "past" | null;
};

export type SlotBoard = {
  slots: SlotCell[];
  message: string | null;
  holiday: { name: string; source: string } | null;
};

/** "h:mm AM/PM" or "HH:MM" -> minutes since midnight, or null. */
export function parseTimeToMinutes(t: string): number | null {
  const m = t.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2]);
  const meridiem = m[3]?.toUpperCase();
  if (meridiem) {
    if (h < 1 || h > 12) return null;
    if (meridiem === "PM" && h !== 12) h += 12;
    if (meridiem === "AM" && h === 12) h = 0;
  } else {
    if (h > 23) return null;
  }
  if (min > 59) return null;
  return h * 60 + min;
}

/** Normalize "09:30 AM" / "9:30 AM" / "14:05" → "9:30 AM" (no leading zero). */
export function normalizeTime(t: string): string {
  const m = t.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)?$/i);
  if (!m) return t;
  let h = Number(m[1]);
  const min = m[2];
  const meridiem = (m[3] ?? "").toUpperCase();
  if (!meridiem) {
    // 24h → 12h for comparison
    const period = h >= 12 ? "PM" : "AM";
    if (h === 0) h = 12;
    else if (h > 12) h -= 12;
    return `${h}:${min} ${period}`;
  }
  return `${h}:${min} ${meridiem}`;
}

export function toDisplay(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const min = minutes % 60;
  const period = h >= 12 ? "PM" : "AM";
  const hh = h % 12 === 0 ? 12 : h % 12;
  return `${hh}:${String(min).padStart(2, "0")} ${period}`;
}

/** Holiday advisory for a date (non-blocking): booking stays allowed for emergencies. */
export async function holidayAdvisoryFor(date: string): Promise<{ name: string; source: string } | null> {
  if (!PUBLIC_API_HOLIDAY_ENABLED) return null;
  try {
    const year = Number(date.slice(0, 4));
    const { data } = await getHolidays(HOLIDAY_STATE_DEFAULT, year);
    const hit = isHolidayOn(data, date, HOLIDAY_STATE_DEFAULT);
    return hit ? { name: hit.name, source: hit.source } : null;
  } catch {
    return null;
  }
}

export const DAY_NAMES = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;

/**
 * Weekday for a `YYYY-MM-DD` string.
 *
 * Parsed as UTC on purpose (audit R4): `new Date("YYYY-MM-DDT00:00:00")` is a
 * LOCAL-time parse, so a server whose timezone differs from the clinic's —
 * an aaPanel box defaulting to UTC while clinics run IST — resolved the wrong
 * weekday and a doctor's schedule silently came back empty. The date carries
 * no time and no offset, so it is a calendar date: UTC is the honest reading.
 */
export function weekdayOf(date: string): number {
  return new Date(`${date}T00:00:00Z`).getUTCDay();
}

/** Name of the weekday (lowercase, e.g. "monday") for a YYYY-MM-DD string. */
export function weekdayName(date: string): string {
  return DAY_NAMES[weekdayOf(date)];
}

/** Cached holiday advisory + schedule/booked windows for one (doctor, date). */
type SlotCacheEntry = {
  holiday: { name: string; source: string } | null;
  schedules: (typeof schema.doctorSchedules.$inferSelect)[];
  booked: string[];
  expiresAtMs: number;
};

/** Per-process memo. Keyed by doctor+date; a short TTL keeps booking latency out of the read. */
const slotCache = new Map<string, SlotCacheEntry>();
const SLOT_CACHE_TTL_MS = 30_000;
const SLOT_CACHE_MAX = 500;

/**
 * The expensive half of the slot computation — clinics, schedules, booked
 * times and the holiday call — memoized for SLOT_CACHE_TTL_MS.
 *
 * The point (audit P3): `holidayAdvisoryFor` reaches an external API on every
 * invocation, so a patient polling the tracker once a second multiplied that
 * outbound call. The cacheable parts change only when the doctor edits their
 * schedule or someone books, not on every read; the is-today filter is applied
 * AFTER this returns, so a cached entry is never stale in a way a patient
 * could exploit to book a taken slot.
 */
async function loadSlotContext(doctorId: number, date: string, clinicId?: number) {
  const key = `${doctorId}:${date}:${clinicId ?? "all"}`;
  const hit = slotCache.get(key);
  if (hit && hit.expiresAtMs > Date.now()) return hit;

  const holiday = await holidayAdvisoryFor(date);

  let clinicIds: number[] = [];
  if (clinicId && Number.isInteger(clinicId) && clinicId > 0) {
    clinicIds = [clinicId];
  } else {
    const clinics = await db
      .select({ id: schema.doctorClinics.id })
      .from(schema.doctorClinics)
      .where(and(eq(schema.doctorClinics.doctorId, doctorId), eq(schema.doctorClinics.isActive, true)));
    clinicIds = clinics.map((c) => c.id);
  }

  let schedules: (typeof schema.doctorSchedules.$inferSelect)[] = [];
  if (clinicIds.length > 0) {
    schedules = await db
      .select()
      .from(schema.doctorSchedules)
      .where(
        and(
          eq(schema.doctorSchedules.dayOfWeek, DAY_NAMES[weekdayOf(date)] as never),
          eq(schema.doctorSchedules.isActive, true),
          inArray(schema.doctorSchedules.doctorClinicId, clinicIds)
        )
      );
  }

  const bookedRows = await db
    .select({ time: schema.appointments.time })
    .from(schema.appointments)
    .where(
      and(
        eq(schema.appointments.doctorId, doctorId),
        eq(schema.appointments.date, date as never),
        ne(schema.appointments.status, "cancelled")
      )
    );

  const entry: SlotCacheEntry = {
    holiday,
    schedules,
    booked: bookedRows.map((r) => normalizeTime(r.time)),
    expiresAtMs: Date.now() + SLOT_CACHE_TTL_MS,
  };
  // Bound the memo so a crawl over doctor ids cannot grow it without limit.
  if (slotCache.size >= SLOT_CACHE_MAX) {
    const oldest = slotCache.keys().next().value;
    if (oldest) slotCache.delete(oldest);
  }
  slotCache.set(key, entry);
  return entry;
}

/** Drop every cached slot context (call after a booking or a schedule edit). */
export function invalidateSlotCache(): void {
  slotCache.clear();
}

/** Chronological 30-minute candidate slots for a date: the doctor's active
 *  schedule windows, or the default OPD times when no schedule rows exist
 *  (weekday only — Sunday is handled by the callers' day-off message). */
const DEFAULT_OPD_TIMES = [
  "9:30 AM", "10:00 AM", "10:30 AM", "11:00 AM", "11:30 AM",
  "12:00 PM", "12:30 PM", "2:30 PM", "3:00 PM", "3:30 PM",
  "4:00 PM", "4:30 PM", "5:00 PM", "5:30 PM"
];

function slotsFromSchedules(schedules: (typeof schema.doctorSchedules.$inferSelect)[]): string[] {
  const slots = new Set<string>();
  for (const s of schedules) {
    if (s.is24Hours) {
      for (let t = 0; t < 24 * 60; t += 30) {
        slots.add(toDisplay(t));
      }
    } else {
      const start = parseTimeToMinutes(s.startTime ?? "");
      const end = parseTimeToMinutes(s.endTime ?? "");
      if (start === null || end === null) continue;
      let endAdj = end;
      if (end <= start) endAdj = end + 24 * 60;
      for (let t = start; t < endAdj; t += 30) {
        slots.add(toDisplay(t % (24 * 60)));
      }
    }
  }
  return [...slots];
}

function candidatesFor(date: string, schedules: (typeof schema.doctorSchedules.$inferSelect)[]): string[] {
  return schedules.length === 0 ? DEFAULT_OPD_TIMES : slotsFromSchedules(schedules);
}

/**
 * The free 30-minute slots for a doctor on a date.
 *
 * Slots come from the doctor's active schedule windows, minus
 * booked/cancelled-excluded appointments, minus past times for today, sorted
 * chronologically. Extracted so the web route (`app/api/patient/available-slots`)
 * and the mobile one share one implementation — the two must never drift on
 * what a patient is allowed to book.
 */
export async function getAvailableSlots(doctorId: number, date: string, clinicId?: number): Promise<AvailableSlots> {
  const ctx = await loadSlotContext(doctorId, date, clinicId);
  const holiday = ctx.holiday;
  const schedules = ctx.schedules;

  const booked = new Set(ctx.booked);
  // "Today" and "now" are IST calendar facts (appointment dates are IST
  // dates; the host clock is UTC) — the host-clock version of this check
  // mis-filtered past slots by 5.5 h.
  const isToday = date === todayStr();
  const nowMin = istMinutesNow();

  if (schedules.length === 0 && weekdayOf(date) === 0) {
    return { slots: [], message: "Doctor is not available on Sunday.", holiday };
  }

  const free = candidatesFor(date, schedules)
    .filter((slot) => !booked.has(slot))
    .filter((slot) => {
      if (!isToday) return true;
      const min = parseTimeToMinutes(slot);
      return min !== null && min > nowMin;
    })
    // Chronological, not lexicographic ("9:00 AM" sorts before "10:00 AM"
    // as text, which puts the morning's last slot first).
    .sort((a, b) => (parseTimeToMinutes(a) ?? 0) - (parseTimeToMinutes(b) ?? 0));

  return { slots: free, message: null, holiday };
}

/**
 * The FULL slot board for a doctor on a date — every schedule slot with an
 * available flag (patient dashboard audit §4.3). The booking UI renders the
 * whole board so unavailable slots are visibly disabled ("Already booked" /
 * "Time has passed") instead of vanishing; `getAvailableSlots` stays the
 * booking-time source of truth and the mobile mirror is unchanged.
 */
export async function getSlotBoard(doctorId: number, date: string, clinicId?: number): Promise<SlotBoard> {
  const ctx = await loadSlotContext(doctorId, date, clinicId);
  const holiday = ctx.holiday;
  const schedules = ctx.schedules;

  if (schedules.length === 0 && weekdayOf(date) === 0) {
    return { slots: [], message: "Doctor is not available on Sunday.", holiday };
  }

  const booked = new Set(ctx.booked);
  const isToday = date === todayStr();
  const nowMin = istMinutesNow();

  const slots = candidatesFor(date, schedules)
    .sort((a, b) => (parseTimeToMinutes(a) ?? 0) - (parseTimeToMinutes(b) ?? 0))
    .map((time): SlotCell => {
      if (booked.has(time)) return { time, available: false, reason: "booked" };
      if (isToday) {
        const min = parseTimeToMinutes(time);
        if (min !== null && min <= nowMin) return { time, available: false, reason: "past" };
      }
      return { time, available: true, reason: null };
    });

  return { slots, message: null, holiday };
}
