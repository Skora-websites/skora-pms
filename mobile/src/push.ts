/**
 * Native push — the wake-up path for SOS dispatch.
 *
 * The server fans out through the Expo push service (`lib/push/native.ts`)
 * with `{ title, body, data: { url, tag }, critical }`. Emergency payloads
 * arrive high-priority with the iOS critical-alert entitlement; on Android
 * they land on the `sos-alerts` channel, which Notifee displays as a
 * FULL-SCREEN INTENT so the offer reaches the doctor over a locked screen —
 * the 20-second accept window is useless if the phone never wakes up.
 *
 * Token registration: POST /api/mobile/device-tokens { token, platform }
 * (every role may register; DELETE on sign-out drops this device only).
 */
import * as Notifications from "expo-notifications";
import * as Device from "expo-device";
import { Platform } from "react-native";
import notifee, { AndroidImportance } from "@notifee/react-native";
import { api } from "./api";

export const SOS_CHANNEL_ID = "sos-alerts";

/** Map the server's web paths onto this app's routes. */
export function routeForPushUrl(url: string | undefined): string {
  if (!url) return "/(patient)";
  if (url.startsWith("/doctor")) return "/doctor";
  if (url.startsWith("/patient")) return "/(patient)";
  return "/(patient)";
}

/** Create the channels (Android) once per launch. */
export async function initNotificationChannels(): Promise<void> {
  if (Platform.OS !== "android") return;
  await notifee.createChannel({
    id: SOS_CHANNEL_ID,
    name: "Emergency dispatch",
    description: "Incoming SOS dispatch offers — critical, full-screen",
    importance: AndroidImportance.HIGH,
    vibration: true,
    sound: "default",
  });
  await notifee.createChannel({
    id: "default",
    name: "General",
    importance: AndroidImportance.DEFAULT,
  });
}

/**
 * Register this device for push. Returns the Expo push token, or null when
 * push cannot work (simulator without a push-capable device, permission
 * denied). The server prunes dead tokens on its own cadence.
 */
export async function registerForPushNotifications(): Promise<string | null> {
  if (!Device.isDevice) return null; // Expo push needs a physical device
  const existing = await Notifications.getPermissionsAsync();
  let status = existing.status;
  if (status !== "granted") {
    const req = await Notifications.requestPermissionsAsync({
      // iOS: allow critical alerts for emergency dispatch
      ios: { allowCriticalAlerts: true, allowSound: true, allowAlert: true },
    });
    status = req.status;
  }
  if (status !== "granted") return null;

  const token = (
    await Notifications.getExpoPushTokenAsync()
  ).data;
  await api.post("/api/mobile/device-tokens", {
    token,
    platform: Platform.OS === "ios" ? "ios" : "android",
  });
  return token;
}

/**
 * Foreground presentation + tap handling. Called once from the root layout.
 * In the foreground, Notifee displays the SOS offer as a full-screen intent
 * (Android) — matching what a locked phone already gets from the system.
 * Taps route through expo-router via the returned deep link.
 */
export function attachNotificationHandlers(onTap: (route: string) => void): void {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: true,
      shouldSetBadge: false,
    }),
  });

  // Expo-notification taps (iOS path; Android taps come through Notifee).
  Notifications.addNotificationResponseReceivedListener((response) => {
    const data = response.notification.request.content.data as { url?: string };
    onTap(routeForPushUrl(data?.url));
  });

  // Notifee foreground events — includes full-screen-intent taps on Android.
  void notifee.onForegroundEvent(({ type, detail }) => {
    if (type === 1 /* PRESS */ && detail.notification?.data) {
      const data = detail.notification.data as { url?: string };
      onTap(routeForPushUrl(data?.url));
    }
  });
}

/** Background (headless) taps — registered from index outside React. */
export function registerBackgroundTapHandler(onTap: (route: string) => void): void {
  void notifee.onBackgroundEvent(async ({ type, detail }) => {
    if (type === 1 /* PRESS */ && detail.notification?.data) {
      const data = detail.notification.data as { url?: string };
      onTap(routeForPushUrl(data?.url));
    }
  });
}
