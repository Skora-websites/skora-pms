/**
 * Screen 7 — Incoming SOS Dispatch Alert.
 * Ported from stitch screen 7: full-bleed crimson alert with the 20s accept
 * window countdown, distance/ETA, masked patient identity, ACCEPT / DECLINE.
 * In the shipped app this arrives as a Notifee full-screen intent; this
 * screen is the in-app equivalent for foreground offers.
 */
import { useEffect, useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Screen, PrimaryButton } from "../../src/components";
import { colors as C, spacing as S, type as T, fontFamily as F } from "../../src/theme";
import { medswift } from "../../src/api";
import { setActiveSosRequest } from "../../src/location-task";

const WINDOW_S = 20;

export default function SosAlert() {
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const id = Number(requestId);
  const [remaining, setRemaining] = useState(WINDOW_S);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (remaining <= 0) {
      // Offer window elapsed — back to duty screen; the server expires the offer.
      router.replace("/doctor");
      return;
    }
    const t = setTimeout(() => setRemaining((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [remaining]);

  const accept = async () => {
    setBusy(true);
    const res = await medswift.acceptSos(id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    // The background GPS task pings THIS case until it completes.
    await setActiveSosRequest(id);
    router.replace({ pathname: "/doctor/navigation", params: { requestId: String(id) } });
  };

  const decline = async () => {
    setBusy(true);
    await medswift.declineSos(id);
    setBusy(false);
    router.replace("/doctor");
  };

  return (
    <Screen style={{ backgroundColor: C.sosCrimson }}>
      <View style={{ flex: 1, justifyContent: "center", padding: S.xl }}>
        <View style={{ alignItems: "center" }}>
          <View style={styles.ring}>
            <Ionicons name="alert" size={44} color={C.onError} />
          </View>
          <Text style={[T.labelLg, { color: C.onError, fontFamily: F.bodySemibold, letterSpacing: 2, marginTop: S.lg }]}>
            INCOMING SOS DISPATCH
          </Text>
          <Text style={[T.displayLg, { color: C.onError, fontFamily: F.display, marginTop: 4 }]}>
            CHEST PAIN / CARDIAC
          </Text>
        </View>

        {/* Countdown */}
        <View style={{ alignItems: "center", marginTop: S.xl }}>
          <Text style={[{ fontSize: 56, color: C.onError, fontFamily: F.mono }]}>{remaining}</Text>
          <Text style={[T.labelMd, { color: "rgba(255,255,255,0.8)" }]}>SECONDS — ACCEPT WINDOW</Text>
        </View>

        {/* Trip facts */}
        <View style={styles.factsCard}>
          <View style={styles.factRow}>
            <Ionicons name="car" size={18} color={C.clinicalTeal} />
            <Text style={[T.bodyMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>1.4 km • 5 mins away</Text>
          </View>
          <View style={styles.factRow}>
            <Ionicons name="location" size={18} color={C.clinicalTeal} />
            <View style={{ flex: 1 }}>
              <Text style={[T.bodyMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>Palm Grove Apts, 100ft Rd</Text>
              <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>Indiranagar, Bengaluru • Patient: Aarav M. (34M)</Text>
            </View>
          </View>
        </View>

        {error ? <Text style={[T.bodySm, { color: C.onError, textAlign: "center", marginBottom: S.md }]}>{error}</Text> : null}

        <PrimaryButton label={busy ? "…" : "ACCEPT SOS"} icon="checkmark-circle" tone="success" onPress={accept} disabled={busy} />
        <PrimaryButton label="Decline" tone="outline" onPress={decline} disabled={busy} style={{ marginTop: S.md, borderColor: "rgba(255,255,255,0.6)" }} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  ring: {
    width: 96,
    height: 96,
    borderRadius: 48,
    backgroundColor: "rgba(255,255,255,0.18)",
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 2,
    borderColor: "rgba(255,255,255,0.5)",
  },
  factsCard: {
    backgroundColor: C.cardBg,
    borderRadius: 12,
    padding: S.lg,
    marginTop: S.xl,
    marginBottom: S.xl,
    gap: S.md,
  },
  factRow: { flexDirection: "row", alignItems: "center", gap: S.md },
});
