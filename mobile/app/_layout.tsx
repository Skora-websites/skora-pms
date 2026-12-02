import { Stack, useRouter } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect } from "react";
import NetInfo from "@react-native-community/netinfo";
import { colors } from "../src/theme";
import { ensureDeviceId } from "../src/api";
import { restoreSession } from "../src/auth";
import {
  initNotificationChannels,
  attachNotificationHandlers,
  registerForPushNotifications,
} from "../src/push";
import { flushEmrQueue } from "../src/offline-emr";

/**
 * Launch pipeline: device attestation id (Invariant B), persisted session,
 * notification channels, push token registration, tap routing — and the
 * offline-EMR flush at launch + on connectivity regain (spec Flow 6.3).
 */
function useLaunchPipeline() {
  const router = useRouter();
  useEffect(() => {
    void (async () => {
      await ensureDeviceId();
      await restoreSession();
      await initNotificationChannels();
      attachNotificationHandlers((route) => router.push(route as never));
      await registerForPushNotifications();
      await flushEmrQueue();
    })();
    // Connectivity regain: flush whatever the doctor recorded offline.
    const unsub = NetInfo.addEventListener((state) => {
      if (state.isConnected) void flushEmrQueue();
    });
    return unsub;
  }, [router]);
}

export default function RootLayout() {
  useLaunchPipeline();

  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.surface },
        }}
      >
        <Stack.Screen name="index" />
        <Stack.Screen name="login" />
        <Stack.Screen name="(patient)" />
        <Stack.Screen name="doctor" />
        <Stack.Screen name="sos/confirm" options={{ presentation: "modal" }} />
        <Stack.Screen name="sos/tracking" options={{ gestureEnabled: false }} />
      </Stack>
    </>
  );
}
