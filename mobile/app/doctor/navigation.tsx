/**
 * Screen 8 — Active SOS Navigation & OTP.
 * Ported from stitch screen 8: turn-by-turn banner, live map to the patient,
 * masked call, and the OTP verify entry that starts the consultation.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import MapView, { Marker, Polyline } from "react-native-maps";
import * as Location from "expo-location";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Screen, Card, PrimaryButton } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift, type SosStatus } from "../../src/api";

export default function SosNavigation() {
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const id = Number(requestId);
  const [status, setStatus] = useState<SosStatus | null>(null);
  const [ownPosition, setOwnPosition] = useState<{ lat: number; lng: number } | null>(null);
  const [otp, setOtp] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mapRef = useRef<MapView | null>(null);

  const poll = useCallback(async () => {
    const res = await medswift.sosStatus(id);
    if (res.ok) setStatus(res.data);
  }, [id]);

  useEffect(() => {
    void poll();
    const t = setInterval(poll, 4000);
    return () => clearInterval(t);
  }, [poll]);

  // Camera follows the route: re-fit when either end moves.
  const markArrived = async () => {
    setBusy(true);
    await medswift.markArrived(id);
    setBusy(false);
    void poll();
  };

  const verify = async () => {
    setBusy(true);
    setError(null);
    const res = await medswift.verifyOtp(id, otp);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.push({ pathname: "/doctor/emr", params: { requestId: String(id) } });
  };

  // The doctor's own live GPS (foreground watch) — drives the self marker
  // and the route line. The background task keeps streaming to the server
  // independently.
  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    (async () => {
      const { status: perm } = await Location.requestForegroundPermissionsAsync();
      if (perm !== "granted") return;
      sub = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.High, timeInterval: 4000, distanceInterval: 5 },
        (pos) => setOwnPosition({ lat: pos.coords.latitude, lng: pos.coords.longitude })
      );
    })();
    return () => sub?.remove();
  }, []);

  // Patient's REAL pickup point from the polled case row — never a constant.
  const patientCoord =
    status?.patientLatitude != null && status?.patientLongitude != null
      ? { latitude: status.patientLatitude, longitude: status.patientLongitude }
      : null;

  // Camera follows the route: re-fit when either end moves.
  useEffect(() => {
    if (!mapRef.current || !patientCoord || !ownPosition) return;
    mapRef.current.fitToCoordinates(
      [patientCoord, { latitude: ownPosition.lat, longitude: ownPosition.lng }],
      { edgePadding: { top: 80, right: 60, bottom: 80, left: 60 }, animated: true }
    );
  }, [ownPosition?.lat, ownPosition?.lng, patientCoord?.latitude, patientCoord?.longitude]);

  return (
    <Screen>
      <View style={styles.mapWrap}>
        <MapView
          ref={mapRef}
          style={{ flex: 1 }}
          initialRegion={{
            latitude: patientCoord?.latitude ?? ownPosition?.lat ?? 12.9716,
            longitude: patientCoord?.longitude ?? ownPosition?.lng ?? 77.5946,
            latitudeDelta: 0.03,
            longitudeDelta: 0.03,
          }}
        >
          {patientCoord ? <Marker coordinate={patientCoord} title="Patient" pinColor={C.sosCrimson} /> : null}
          {ownPosition ? <Marker coordinate={{ latitude: ownPosition.lat, longitude: ownPosition.lng }} title="You" pinColor={C.primary} /> : null}
          {ownPosition && patientCoord ? (
            <Polyline
              coordinates={[{ latitude: ownPosition.lat, longitude: ownPosition.lng }, patientCoord]}
              strokeColor={C.clinicalTeal}
              strokeWidth={4}
            />
          ) : null}
        </MapView>
        <Pressable onPress={() => router.back()} style={styles.back}>
          <Ionicons name="arrow-back" size={22} color={C.onSurface} />
        </Pressable>
      </View>

      <Card style={{ margin: S.page, marginTop: S.lg }}>
        <View style={styles.turnRow}>
          <View style={{ width: 40, height: 40, borderRadius: R.full, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="return-up-forward" size={22} color={C.onPrimaryContainer} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>
              Turn right onto Sector 62 Main Rd • 400m
            </Text>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>Towards Palm Grove Apts, Indiranagar</Text>
          </View>
        </View>
        <View style={[styles.turnRow, { marginTop: S.md }]}>
          <Ionicons name="location" size={16} color={C.clinicalTeal} />
          <Text style={[T.bodyMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>
            {status?.distanceKm ?? "1.4"} km • {status?.etaMinutes ?? 5} mins away
          </Text>
        </View>

        <View style={[styles.turnRow, { marginTop: S.lg }]}>
          <View style={{ flex: 1 }}>
            <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display }]}>Aarav Mehta (34M)</Text>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>Chest Pain / Cardiac • Flat 402</Text>
          </View>
          <PrimaryButton label="Masked Call" icon="call" tone="outline" style={{ paddingVertical: 8, paddingHorizontal: S.md }} onPress={() => void medswift.maskedCallDoctor(id)} />
        </View>

        {/* Arrival + OTP */}
        {!status?.arrivedAt ? (
          <PrimaryButton label="I've arrived — mark arrival" icon="location" onPress={markArrived} disabled={busy} style={{ marginTop: S.lg }} />
        ) : (
          <View style={{ marginTop: S.lg }}>
            <Text style={[T.labelMd, { color: C.onSurfaceVariant }]}>ENTER THE PATIENT'S 6-DIGIT CODE</Text>
            <View style={{ flexDirection: "row", gap: S.md, marginTop: S.sm }}>
              <TextInput
                value={otp}
                onChangeText={(t) => setOtp(t.replace(/\D/g, "").slice(0, 6))}
                keyboardType="number-pad"
                placeholder="······"
                placeholderTextColor={C.outline}
                style={styles.otpInput}
              />
              <PrimaryButton label="Verify & Begin" icon="arrow-forward" onPress={verify} disabled={busy || otp.length !== 6} style={{ paddingHorizontal: S.lg }} />
            </View>
            {error ? <Text style={[T.bodySm, { color: C.error, marginTop: S.sm }]}>{error}</Text> : null}
          </View>
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  mapWrap: { height: 300, backgroundColor: C.surfaceContainer },
  back: {
    position: "absolute",
    top: 48,
    left: S.lg,
    width: 40,
    height: 40,
    borderRadius: R.full,
    backgroundColor: C.cardBg,
    alignItems: "center",
    justifyContent: "center",
    elevation: 3,
  },
  turnRow: { flexDirection: "row", alignItems: "center", gap: S.md },
  otpInput: {
    flex: 1,
    borderWidth: 2,
    borderColor: C.clinicalTeal,
    borderRadius: R.default,
    paddingHorizontal: S.md,
    fontSize: 22,
    letterSpacing: 8,
    fontFamily: F.mono,
    color: C.onSurface,
    textAlign: "center",
    paddingVertical: 8,
  },
});
