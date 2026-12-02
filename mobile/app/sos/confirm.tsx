/**
 * Screen 3 — SOS Emergency Confirmation (modal).
 * Ported from stitch screen 3: pickup pin, landmark field, symptom chips,
 * and the upfront fare estimate (base + distance) before dispatch.
 * Trigger goes to POST /api/mobile/patient/sos/trigger with the Invariant B
 * attestation headers the api client attaches automatically.
 */
import { useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import * as Location from "expo-location";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, Card, PrimaryButton } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift } from "../../src/api";

const SYMPTOMS = [
  "Chest Pain / Cardiac",
  "Breathing Difficulty",
  "High Fever",
  "Injury / Trauma",
  "Pediatric",
  "Other",
];

// Upfront estimate mirrors the server's SOS_FARE defaults; the case bill
// settles on the owner's configured pricing at completion.
const BASE_FARE = 699;
const PER_KM = 110;

export default function SosConfirm() {
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(null);
  const [landmark, setLandmark] = useState("");
  const [symptom, setSymptom] = useState(SYMPTOMS[0]);
  const [distanceKm, setDistanceKm] = useState(1.8);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === "granted") {
        const pos = await Location.getCurrentPositionAsync({});
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
      }
    })();
  }, []);

  const total = Math.max(BASE_FARE, BASE_FARE + Math.round(distanceKm * PER_KM));

  const dispatch = async () => {
    setSending(true);
    setError(null);
    const res = await medswift.triggerSos({
      latitude: coords?.lat ?? 12.9716,
      longitude: coords?.lng ?? 77.5946,
      complaint: symptom,
      notes: landmark || undefined,
    });
    setSending(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    router.replace({ pathname: "/sos/tracking", params: { requestId: String(res.data.requestId) } });
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <Pressable onPress={() => router.back()} style={styles.close}>
          <Ionicons name="close" size={24} color={C.onSurface} />
        </Pressable>

        <View style={styles.titleRow}>
          <Ionicons name="alert-circle" size={22} color={C.sosCrimson} />
          <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display }]}>Confirm SOS Dispatch</Text>
        </View>
        <Text style={[T.bodySm, { color: C.success, fontFamily: F.bodySemibold }]}>
          Nearest MD on duty • ~8 mins away · Ready
        </Text>

        {/* Pickup pin */}
        <Card style={{ marginTop: S.lg }}>
          <Text style={[T.labelMd, { color: C.onSurfaceVariant }]}>DRAG PIN TO ADJUST</Text>
          <View style={[styles.mapHint, { backgroundColor: C.surfaceLow }]}>
            <Ionicons name="location" size={28} color={C.sosCrimson} />
          </View>
          <View style={styles.pinRow}>
            <Ionicons name="navigate" size={14} color={C.clinicalTeal} />
            <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>
              {coords ? `${coords.lat.toFixed(4)}, ${coords.lng.toFixed(4)}` : "Locating…"}
            </Text>
          </View>
          <TextInput
            value={landmark}
            onChangeText={setLandmark}
            placeholder="Flat / House No. / Landmark"
            placeholderTextColor={C.outline}
            style={styles.input}
          />
        </Card>

        {/* Symptom select */}
        <Text style={[T.labelLg, { color: C.onSurface, fontFamily: F.bodySemibold, marginTop: S.xl }]}>
          Select Primary Emergency Symptom
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: S.sm, marginTop: S.md }}>
          {SYMPTOMS.map((s) => (
            <Pressable
              key={s}
              onPress={() => setSymptom(s)}
              style={[styles.symptomChip, symptom === s && styles.symptomActive]}
            >
              <Text style={[T.labelMd, { color: symptom === s ? C.onError : C.onErrorContainer, fontFamily: F.bodySemibold }]}>
                {s}
              </Text>
            </Pressable>
          ))}
        </View>

        {/* Upfront fare */}
        <Card style={{ marginTop: S.xl, backgroundColor: C.surfaceLow }}>
          <View style={styles.fareRow}>
            <Text style={[T.bodyMd, { color: C.onSurfaceVariant }]}>Base Emergency Visit</Text>
            <Text style={[T.bodyMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>₹{BASE_FARE}</Text>
          </View>
          <View style={styles.fareRow}>
            <Text style={[T.bodyMd, { color: C.onSurfaceVariant }]}>Distance & Rapid Kit Fee ({distanceKm} km)</Text>
            <Text style={[T.bodyMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>₹{Math.round(distanceKm * PER_KM)}</Text>
          </View>
          <View style={[styles.fareRow, { borderTopWidth: 1, borderTopColor: C.outlineVariant, paddingTop: S.md, marginTop: S.sm }]}>
            <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.display }]}>Total Upfront Fare</Text>
            <Text style={[T.headlineMd, { color: C.primary, fontFamily: F.display }]}>₹{total}</Text>
          </View>
        </Card>

        {error ? <Text style={[T.bodySm, { color: C.error, marginTop: S.md, textAlign: "center" }]}>{error}</Text> : null}

        <PrimaryButton label={sending ? "DISPATCHING…" : "DISPATCH SOS NOW"} icon="alert-circle" tone="sos" onPress={dispatch} disabled={sending} style={{ marginTop: S.xl }} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  close: { alignSelf: "flex-end", padding: 4 },
  titleRow: { flexDirection: "row", alignItems: "center", gap: S.sm, marginTop: S.sm },
  mapHint: { height: 110, borderRadius: R.default, alignItems: "center", justifyContent: "center", marginTop: S.md },
  pinRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: S.sm },
  input: {
    marginTop: S.md,
    borderWidth: 1,
    borderColor: C.outlineVariant,
    borderRadius: R.default,
    paddingHorizontal: S.md,
    paddingVertical: 10,
    fontSize: 14,
    color: C.onSurface,
    backgroundColor: C.cardBg,
  },
  symptomChip: {
    paddingHorizontal: S.md,
    paddingVertical: 8,
    borderRadius: R.full,
    backgroundColor: C.errorContainer,
    borderWidth: 1,
    borderColor: C.sosCrimson,
  },
  symptomActive: { backgroundColor: C.sosCrimson },
  fareRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4 },
});
