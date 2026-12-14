import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/**
 * Duty mode: whether a doctor is on duty.
 *
 * Single source of truth is `users.on_duty` — the only duty column anything
 * writes (`setDoctorOnDuty`) and the one the SOS broadcast reads. The old
 * `clinic_on_duty`/`home_visit_on_duty` pair had NO writer, so the header pill
 * could never leave "Offline" while its tooltip advertised a toggle that did
 * not exist (audit H5).
 */
export type DutyMode = "off" | "on";

export function dutyModeOf(onDuty: boolean | null | undefined): DutyMode {
  return onDuty ? "on" : "off";
}

/**
 * Generate a globally-unique invoice number. The legacy scheme
 * (`INV-` + last 6 digits of the ms timestamp) repeats every ~16.7 minutes,
 * which collides on the `billings.bill_number` unique index (and across
 * doctors, since the index is global). The full timestamp + random suffix
 * makes collisions practically impossible while keeping an invoice-like
 * format. On retry (rare), the caller simply generates a fresh number.
 */
export function generateBillNumber(): string {
  return `INV-${Date.now()}-${Math.floor(100 + Math.random() * 900)}`;
}

/** Time-of-day greeting for dashboard headers (Good morning/afternoon/evening). */
export function timeGreeting(d: Date = new Date()): string {
  const h = d.getHours();
  if (h < 12) return "Good morning";
  if (h < 17) return "Good afternoon";
  return "Good evening";
}

/** First token of a full name, honoring salutations like "Dr." / "Mr.". */
export function firstName(fullName: string | null | undefined): string {
  const tokens = (fullName ?? "").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "Doctor";
  // Skip a leading salutation ("Dr. Arjun" → "Arjun", "Dr Arjun" → "Arjun").
  if (tokens.length > 1 && /^(dr|mr|mrs|ms|prof)\.?$/i.test(tokens[0])) return tokens[1];
  return tokens[0];
}

/**
 * Local server date as YYYY-MM-DD.
 *
 * The app is used by Indian clinics. Appointment dates are IST calendar
 * dates, but the deployed server's OS clock is UTC — using the host's local
 * components (or `toISOString().slice(0,10)`) makes "today" wrong for 5.5
 * hours every day (00:00–05:30 IST): the doctor's "Today's Scheduled Clinic
 * Queue" goes empty every evening, KPI "today" counts and bill dates slip a
 * day. This helper formats in the display timezone (IST) and is the single
 * source of truth for server-side date-of-day.
 */
export function todayStr(d: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: DISPLAY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/** Current time-of-day in the display timezone as minutes since midnight —
 *  the "now" every slot/past-time comparison must use, never the host
 *  clock (UTC), which runs 5.5 h behind IST on the deployed server. */
export function istMinutesNow(d: Date = new Date()): number {
  const hm = new Intl.DateTimeFormat("en-GB", {
    timeZone: DISPLAY_TIME_ZONE,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
}

/** Format a number as Indian Rupees. */
export function formatINR(value: number | string | null | undefined) {
  const n = Number(value ?? 0);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format(n);
}

/** All timestamps are stored UTC; every UI renders them in Kolkata time. */
export const DISPLAY_TIME_ZONE = "Asia/Kolkata";

export function formatDate(d: Date | string | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: DISPLAY_TIME_ZONE,
  });
}

export function formatDateTime(d: Date | string | null | undefined) {
  if (!d) return "—";
  const date = typeof d === "string" ? new Date(d) : d;
  return date.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    timeZone: DISPLAY_TIME_ZONE,
  });
}

export function timeAgo(d: Date | string | null | undefined) {
  if (!d) return "";
  const date = typeof d === "string" ? new Date(d) : d;
  const seconds = Math.floor((Date.now() - date.getTime()) / 1000);
  const intervals: [number, string][] = [
    [31536000, "year"],
    [2592000, "month"],
    [604800, "week"],
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [secs, label] of intervals) {
    const count = Math.floor(seconds / secs);
    if (count >= 1) return `${count} ${label}${count > 1 ? "s" : ""} ago`;
  }
  return "just now";
}

export function initials(name: string) {
  return name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

/**
 * Doctor name for patient-facing surfaces: salutation + name, without the
 * doubled title doctors who typed "Dr …" as their own name would otherwise
 * get ("Dr. Dr Amit"). If the name already opens with a Dr title, it is
 * shown as typed and the salutation is dropped; the same rule the
 * prescription PDF applies.
 */
export function doctorDisplayName(salutation: string | null | undefined, name: string | null | undefined): string {
  const n = (name ?? "").trim();
  if (!n) return "";
  return /^dr\.?\s/i.test(n) || !salutation ? n : `${salutation} ${n}`.trim();
}

/**
 * Normalized wa.me link for a stored patient phone number, or null when the
 * number is unusable. Strips everything but digits, drops a leading "0"
 * trunk prefix, and defaults the country code to India (91) when the number
 * carries none — matching the legacy WhatsApp quick-action behaviour.
 */
export function waMeLink(phone: string | null | undefined): string | null {
  const digits = (phone ?? "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  // Drop a trunk prefix before prefixing the country code — a stored
  // "09812345670" and a bare "9812345670" are the same Indian mobile.
  const stripped = digits.replace(/^0+/, "");
  if (stripped.length < 10) return null;
  const withCountry = stripped.length === 10 ? `91${stripped}` : stripped;
  if (withCountry.length < 11 || withCountry.length > 15) return null;
  return `https://wa.me/${withCountry}`;
}

export function slugify(
  input: string,
  opts?: { maxLength?: number; fallback?: string }
): string {
  const clean = input
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const trimmed = opts?.maxLength ? clean.slice(0, opts.maxLength).replace(/-+$/g, "") : clean;
  return trimmed || (opts?.fallback ?? "");
}

/**
 * Neutralize spreadsheet formula injection for CSV/XLSX export cells.
 *
 * Cells whose first character is =, +, - or @ may be evaluated as formulas
 * by desktop spreadsheet applications when an exported file is opened.
 * Exported values include patient-controlled free text (names, remarks,
 * notes), so prefix a dangerous leading character with a single quote —
 * the standard guard that renders the cell as literal text.
 */
const SPREADSHEET_FORMULA_PREFIX = /^[=+\-@]/;

export function sanitizeSpreadsheetCell(value: string | number | null | undefined): string {
  const s = value === null || value === undefined ? "" : String(value);
  return SPREADSHEET_FORMULA_PREFIX.test(s) ? `'${s}` : s;
}
