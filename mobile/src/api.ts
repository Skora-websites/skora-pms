/**
 * MedSwift API client — the single seam to the SkoraCare backend's
 * `/api/mobile/**` namespace (cookie-session based, `{ data } | { error }`
 * envelope). Every screen goes through this; no screen fetches directly.
 */
import Constants from "expo-constants";
import { Platform } from "react-native";

const BASE_URL: string =
  (Constants.expoConfig?.extra as { apiBaseUrl?: string } | undefined)?.apiBaseUrl ??
  "http://10.0.2.2:3000";

/** Session cookie persisted by the auth screen (expo-secure-store). */
let sessionCookie: string | null = null;

export function setSessionCookie(cookie: string | null) {
  sessionCookie = cookie;
}

export function getSessionCookie() {
  return sessionCookie;
}

/** Headers every request carries — including the Invariant B attestations. */
function baseHeaders(): Record<string, string> {
  const h: Record<string, string> = {
    "Content-Type": "application/json",
    // Invariant B: the SOS API is mobile-app-only. These two headers are what
    // strict mode (SOS_REQUIRE_NATIVE_PLATFORM=1) requires — a native shell
    // must send them on EVERY SOS request.
    "X-Client-Platform": Platform.select({ ios: "ios", android: "android", default: "android" })!,
    "X-Device-ID": deviceId,
  };
  if (sessionCookie) h.Cookie = sessionCookie;
  return h;
}

/** Stable per-install device id (Invariant B attestation + device binding). */
let deviceId = "";
export async function ensureDeviceId() {
  if (deviceId) return deviceId;
  const SecureStore = await import("expo-secure-store");
  const Crypto = await import("expo-crypto");
  let id = await SecureStore.getItemAsync("medswift_device_id");
  if (!id) {
    id = `rn-${Crypto.randomUUID()}`;
    await SecureStore.setItemAsync("medswift_device_id", id);
  }
  deviceId = id;
  return deviceId;
}

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

async function request<T>(method: string, path: string, body?: unknown): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`${BASE_URL}${path}`, {
      method,
      headers: baseHeaders(),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as { data?: T; error?: string } | null;
    if (!res.ok) {
      return { ok: false, error: json?.error ?? `Request failed (${res.status})`, status: res.status };
    }
    return { ok: true, data: (json?.data ?? json) as T };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
      status: 0,
    };
  }
}

export const api = {
  get: <T>(path: string) => request<T>("GET", path),
  post: <T>(path: string, body?: unknown) => request<T>("POST", path, body),
  delete: <T>(path: string) => request<T>("DELETE", path),
};

// ── Typed endpoints the screens use ────────────────────────────────────

export type SosStatus = {
  id: number;
  status: string;
  /** The patient's pickup point — the map anchors on this, never a constant. */
  patientLatitude: number | null;
  patientLongitude: number | null;
  doctor: {
    name: string | null;
    phone: string | null;
    liveLatitude: number | null;
    liveLongitude: number | null;
    lastSeenAt: string | null;
    caseStatus: string | null;
  } | null;
  etaMinutes: number | null;
  distanceKm: number | null;
  arrivedAt: string | null;
  otpVerifiedAt: string | null;
  billingId: number | null;
  fare: number | null;
  maskedCallAvailable?: boolean;
};

export type DoctorFeed = {
  offers: Array<{
    requestId: number;
    distanceKm: number | null;
    complaint: string | null;
    patient: string;
    expiresInS: number;
  }>;
  active: {
    requestId: number;
    patient: string;
    complaint: string | null;
    etaMinutes: number | null;
    distanceKm: number | null;
    otp: string | null;
    arrived: boolean;
    verified: boolean;
    fare: number | null;
  } | null;
};

export const medswift = {
  /** POST /api/mobile/patient/sos/trigger — one-tap SOS dispatch. */
  triggerSos: (input: { latitude: number; longitude: number; radius_km?: number; complaint?: string; notes?: string }) =>
    api.post<{ requestId: number }>("/api/mobile/patient/sos/trigger", input),

  /** GET /api/mobile/patient/sos/status/{id} — the live tracker payload. */
  sosStatus: (requestId: number) => api.get<SosStatus>(`/api/mobile/patient/sos/status/${requestId}`),

  /** POST /api/mobile/patient/sos/{id}/location — patient pickup-point update. */
  updateSosLocation: (requestId: number, latitude: number, longitude: number) =>
    api.post(`/api/mobile/patient/sos/${requestId}/location`, { latitude, longitude }),

  /** POST /api/mobile/patient/sos/{id}/call — masked voice bridge. */
  maskedCallPatient: (requestId: number) => api.post(`/api/mobile/patient/sos/${requestId}/call`),

  /** POST /api/mobile/doctor/sos/{id}/call — doctor-side masked bridge. */
  maskedCallDoctor: (requestId: number) => api.post(`/api/mobile/doctor/sos/${requestId}/call`),

  /** GET /api/mobile/doctor/sos/feed — offers + active case. */
  doctorFeed: () => api.get<DoctorFeed>("/api/mobile/doctor/sos/feed"),

  /** Doctor dispatch actions (thin mobile routes over the server actions). */
  acceptSos: (requestId: number) => api.post(`/api/mobile/doctor/sos/${requestId}/accept`),
  declineSos: (requestId: number) => api.post(`/api/mobile/doctor/sos/${requestId}/decline`),
  markArrived: (requestId: number) => api.post(`/api/mobile/doctor/sos/${requestId}/arrived`),
  verifyOtp: (requestId: number, otp: string) =>
    api.post(`/api/mobile/doctor/sos/${requestId}/verify-otp`, { otp }),
  completeSos: (requestId: number) => api.post(`/api/mobile/doctor/sos/${requestId}/complete`),

  // ── Real-data reads for the content screens ──────────────────────────

  /** GET /api/mobile/patient/home — dashboard: greeting, stats, upcoming, consultations. */
  patientHome: () =>
    api.get<{
      greetingName: string;
      stats: Record<string, unknown>;
      upcomingAppointments: Array<{
        id: number;
        date: string;
        time: string;
        status: string;
        doctorName: string | null;
        clinicName: string | null;
      }>;
      consultations: Array<{
        id: number;
        consultationDate: string | null;
        diagnosisNote: string | null;
        doctorName: string | null;
        medications: Array<{ id?: number; name?: string } | string>;
      }>;
    }>("/api/mobile/patient/home"),

  /** GET /api/mobile/patient/doctors — the booking directory. */
  patientDoctors: () =>
    api.get<
      Array<{
        id: number;
        name: string;
        qualification: string | null;
        salutation: string | null;
        city: string | null;
      }>
    >("/api/mobile/patient/doctors"),

  /** GET /api/mobile/patient/available-slots?doctor_id&date&clinic_id — real schedule+blocks. */
  availableSlots: (doctorId: number, date: string, clinicId?: number) =>
    api.get<unknown[]>(
      `/api/mobile/patient/available-slots?doctor_id=${doctorId}&date=${date}${clinicId ? `&clinic_id=${clinicId}` : ""}`
    ),

  /** POST /api/mobile/patient/appointments — book (same action the web uses). */
  bookAppointment: (payload: Record<string, unknown>) =>
    api.post("/api/mobile/patient/appointments", payload),

  /** GET /api/mobile/patient/records — consultation history (the vault). */
  patientRecords: () =>
    api.get<
      Array<{
        id: number;
        consultationDate: string | null;
        diagnosisNote: string | null;
        symptomsNote: string | null;
        doctorName: string | null;
        medications: Array<{ id?: number; name?: string } | string>;
      }>
    >("/api/mobile/patient/records"),

  /** GET /api/mobile/patient/emergency-contacts. */
  emergencyContacts: () => api.get<{ contacts: Array<{ id: number; name: string; phone: string; relationship?: string | null }> }>("/api/mobile/patient/emergency-contacts"),

  /** GET /api/mobile/patient/medical-profile — allergies, conditions, blood group. */
  medicalProfile: () =>
    api.get<{ allergies?: string[]; bloodGroup?: string | null; chronicConditions?: string[] } | null>("/api/mobile/patient/medical-profile"),

  /** GET /api/mobile/doctor/home — today's (read-only) queue + stats. */
  doctorHome: () =>
    api.get<{
      greetingName: string;
      todaysAppointments: Array<{
        id: number;
        date: string;
        time: string;
        status: string;
        patientName?: string | null;
        patientString?: string | null;
      }>;
      stats: Record<string, unknown>;
    }>("/api/mobile/doctor/home"),

  /** GET /api/mobile/doctor/income-expense?period= — the payout ledger. */
  doctorLedger: (period: "month" | "last_month" | "all" = "month") =>
    api.get<{
      rows: Array<{
        id: number;
        amount?: string | number;
        date?: string;
        description?: string | null;
        type?: number | string;
        billingId?: number | null;
      }>;
      incomeTotal: number;
      expenseTotal: number;
    }>(`/api/mobile/doctor/income-expense?period=${period}`),

  /** GET /api/mobile/doctor/profile — the doctor's own user row. */
  doctorProfile: () =>
    api.get<{
      id: number;
      name: string;
      qualification: string | null;
      registrationNumber: string | null;
      email?: string | null;
      phone?: string | null;
      hprId?: string | null;
    }>("/api/mobile/doctor/profile"),
};
