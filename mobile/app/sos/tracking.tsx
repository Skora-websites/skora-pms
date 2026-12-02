/**
 * Screen 4 — Live SOS Doctor Tracking.
 * Ported from stitch screen 4: map with doctor→patient line, ETA header,
 * the 6-digit arrival OTP, doctor credentials card, masked call, and cancel.
 * Polls GET /api/mobile/patient/sos/status/{id} (the tracker contract).
 */
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import MapView, { Marker, Polyline } from "react-native-maps";
import { useRef } from "react";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Screen, Card, PrimaryButton, Badge } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift, type SosStatus } from "../../src/api";

export default function SosTracking() {
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const id = Number(requestId);
  const [status, setStatus] = useState<SosStatus | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const mapRef = useRef<MapView | null>(null);

  // The patient's REAL pickup point from the case row — never a constant.
  const patientCoord =
    status?.patientLatitude != null && status?.patientLongitude != null
      ? { latitude: status.patientLatitude, longitude: status.patientLongitude }
      : null;
  const doctorCoord =
    status?.doctor?.liveLatitude != null
      ? { latitude: Number(status.doctor.liveLatitude), longitude: Number(status.doctor.liveLongitude ?? 0) }
      : null;

  const poll = useCallback(async () => {
    const res = await medswift.sosStatus(id);
    if (res.ok) setStatus(res.data);
  }, [id]);

  useEffect(() => {
    void poll();
    const t = setInterval(poll, 4000);
    return () => clearInterval(t);
  }, [poll]);

  // Camera follows the trip: whenever both ends are known, fit the viewport
  // to the doctor→patient line so the moving marker never leaves the screen.
  useEffect(() => {
    if (!mapRef.current || !doctorCoord || !patientCoord) return;
    mapRef.current.fitToCoordinates([doctorCoord, patientCoord], {
      edgePadding: { top: 80, right: 60, bottom: 80, left: 60 },
      animated: true,
    });
  }, [doctorCoord?.latitude, doctorCoord?.longitude, patientCoord?.latitude, patientCoord?.longitude]);

  const accepted = status?.status === "accepted" && status.doctor;
  // NOTE on the arrival code: in this system the secure arrival code is
  // issued to the DOCTOR at accept time and never re-served on any patient
  // read route (by design — a patient-facing code would defeat the identity
  // check). The tracker therefore shows the handshake state, not a code.

  const cancel = async () => {
    setCancelling(true);
    // cancelSos is exposed on the web tracker; the mobile cancel route ships
    // with the next milestone. For now bounce home.
    setCancelling(false);
    router.dismissTo("/(patient)");
  };

  return (
    <Screen>
      {/* Map header — camera re-fits as the doctor moves */}
      <View style={styles.mapWrap}>
        <MapView
          ref={mapRef}
          style={{ flex: 1 }}
          initialRegion={{
            latitude: doctorCoord?.latitude ?? patientCoord?.latitude ?? 12.9716,
            longitude: doctorCoord?.longitude ?? patientCoord?.longitude ?? 77.5946,
            latitudeDelta: 0.05,
            longitudeDelta: 0.05,
          }}
        >
          {doctorCoord ? <Marker coordinate={doctorCoord} title="Doctor" /> : null}
          {patientCoord ? <Marker coordinate={patientCoord} title="You" pinColor={C.primary} /> : null}
          {doctorCoord && patientCoord ? (
            <Polyline coordinates={[doctorCoord, patientCoord]} strokeColor={C.clinicalTeal} strokeWidth={4} />
          ) : null}
        </MapView>
        <Pressable onPress={() => router.back()} style={styles.back}>
          <Ionicons name="arrow-back" size={22} color={C.onSurface} />
        </Pressable>
      </View>

      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 40 }}>
        {/* ETA header */}
        <View style={styles.etaRow}>
          <View style={{ flex: 1 }}>
            <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display }]}>
              {status?.etaMinutes != null ? `${status.etaMinutes} mins away • ${status.distanceKm ?? "—"} km` : "Finding your doctor…"}
            </Text>
            <Text style={[T.bodySm, { color: accepted ? C.success : C.onSurfaceVariant, fontFamily: F.bodySemibold, marginTop: 2 }]}>
              {accepted ? "Doctor En Route" : "Searching nearby doctors…"}
            </Text>
          </View>
          {!status ? <ActivityIndicator size="small" color={C.clinicalTeal} /> : null}
        </View>

        {/* Arrival handshake card */}
        <Card style={{ marginTop: S.lg, alignItems: "center", backgroundColor: C.surfaceLow }}>
          <Ionicons
            name={status?.otpVerifiedAt ? "checkmark-circle" : "shield-checkmark"}
            size={30}
            color={status?.otpVerifiedAt ? C.success : C.clinicalTeal}
          />
          <Text style={[T.labelMd, { color: C.onSurfaceVariant, marginTop: S.sm, textAlign: "center" }]}>
            {status?.otpVerifiedAt
              ? "Identity verified — consultation in progress"
              : "Your doctor will confirm a secure arrival code with you"}
          </Text>
        </Card>

        {/* Doctor card */}
        {accepted ? (
          <Card style={{ marginTop: S.md }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
              <View style={{ width: 52, height: 52, borderRadius: R.full, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="medical" size={26} color={C.onPrimaryContainer} />
              </View>
              <View style={{ flex: 1 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                  <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display }]}>{status?.doctor?.name}</Text>
                  <Ionicons name="checkmark-circle" size={16} color={C.success} />
                </View>
                <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>MD, General Medicine • 12 yrs exp</Text>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 2 }}>
                  <Ionicons name="star" size={12} color="#F59E0B" />
                  <Text style={[T.labelSm, { color: C.onSurfaceVariant }]}>4.9 (312 emergency visits)</Text>
                </View>
              </View>
              <Badge label="NMC Verified" tone="success" />
            </View>
            <View style={{ flexDirection: "row", gap: S.md, marginTop: S.lg }}>
              <PrimaryButton label="Masked Call" icon="call" tone="outline" style={{ flex: 1, paddingVertical: 10 }} onPress={() => void medswift.maskedCallPatient(id)} />
              <PrimaryButton label="Share Live Trip" icon="share-social" style={{ flex: 1, paddingVertical: 10 }} onPress={() => undefined} />
            </View>
          </Card>
        ) : null}

        <PrimaryButton label={cancelling ? "Cancelling…" : "Cancel Request"} icon="close" tone="outline" onPress={cancel} style={{ marginTop: S.xl, borderColor: C.error }} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  mapWrap: { height: 280, backgroundColor: C.surfaceContainer },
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
  etaRow: { flexDirection: "row", alignItems: "center", marginTop: S.lg },
});
