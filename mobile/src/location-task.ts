/**
 * Background location sharing for the SOS dispatch pipeline (spec Flow 2).
 *
 * While the doctor is on duty (or driving an active case), a headless
 * expo-task-manager task streams GPS fixes; each fix POSTs to
 * `/api/mobile/doctor/sos/location` — the same `updateDoctorLocation` action
 * the web panel drives, so the Redis/PostGIS-side sync, the patient's live
 * tracker and the ETA all see identical data.
 *
 * The task is headless: it reads the ACTIVE case id from SecureStore, which
 * the duty toggle / accept flow keep current. No active case → the fix is
 * dropped (no pointless API calls while merely online).
 *
 * Android needs the foreground service for continuous tracking; the
 * `showsBackgroundLocationIndicator` covers iOS. Permissions live in
 * app.json (ACCESS_BACKGROUND_LOCATION + FOREGROUND_SERVICE_LOCATION).
 */
import * as TaskManager from "expo-task-manager";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import Constants from "expo-constants";
import { Platform } from "react-native";

export const LOCATION_TASK_NAME = "MEDSWIFT_SOS_LOCATION_TASK";
const ACTIVE_REQUEST_KEY = "medswift_active_sos_request";
const ON_DUTY_KEY = "medswift_on_duty";

export async function setActiveSosRequest(requestId: number | null): Promise<void> {
  if (requestId === null) await SecureStore.deleteItemAsync(ACTIVE_REQUEST_KEY);
  else await SecureStore.setItemAsync(ACTIVE_REQUEST_KEY, String(requestId));
}

export async function setOnDuty(onDuty: boolean): Promise<void> {
  await SecureStore.setItemAsync(ON_DUTY_KEY, onDuty ? "1" : "0");
}

async function apiBaseUrl(): Promise<string> {
  return (
    (Constants.expoConfig?.extra as { apiBaseUrl?: string } | undefined)?.apiBaseUrl ??
    "http://10.0.2.2:3000"
  );
}

if (!TaskManager.isTaskDefined(LOCATION_TASK_NAME)) {
  TaskManager.defineTask(LOCATION_TASK_NAME, async ({ data, error }) => {
    if (error) return;
    if (!data || typeof data !== "object" || !("locations" in data)) return;

    const [active] = await Promise.all([
      SecureStore.getItemAsync(ACTIVE_REQUEST_KEY),
      SecureStore.getItemAsync(ON_DUTY_KEY),
    ]);
    const requestId = active ? Number(active) : NaN;
    if (!Number.isInteger(requestId) || requestId <= 0) return;

    const cookie = await SecureStore.getItemAsync("medswift_session_cookie");
    if (!cookie) return;

    const base = await apiBaseUrl();
    for (const fix of (data as { locations: Location.LocationObject[] }).locations) {
      try {
        await fetch(`${base}/api/mobile/doctor/sos/location`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Cookie: cookie,
            "X-Client-Platform": Platform.OS === "ios" ? "ios" : "android",
          },
          body: JSON.stringify({
            requestId,
            latitude: fix.coords.latitude,
            longitude: fix.coords.longitude,
          }),
        }).catch(() => undefined);
      } catch {
        /* dropped fix — the next one arrives in seconds */
      }
    }
  });
}

/** Start streaming (duty toggle ON / case accepted). */
export async function startSosLocationSharing(): Promise<void> {
  const { status } = await Location.requestBackgroundPermissionsAsync();
  if (status !== "granted") return;
  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if (started) return;
  await Location.startLocationUpdatesAsync(LOCATION_TASK_NAME, {
    accuracy: Location.Accuracy.High,
    // The server's documented ping cadence is 4s; the OS batches under the
    // hood, which is fine — the tracker interpolates between fixes.
    timeInterval: 4000,
    distanceInterval: 5,
    showsBackgroundLocationIndicator: true,
    foregroundService: Platform.OS === "android" ? { notificationTitle: "MedSwift SOS active", notificationBody: "Sharing live location with your patient." } : undefined,
    pausesUpdatesAutomatically: false,
  });
}

/** Stop streaming (duty toggle OFF / case completed). */
export async function stopSosLocationSharing(): Promise<void> {
  const started = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK_NAME);
  if (started) await Location.stopLocationUpdatesAsync(LOCATION_TASK_NAME);
  await setActiveSosRequest(null);
}
