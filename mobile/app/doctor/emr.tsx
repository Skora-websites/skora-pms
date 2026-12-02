/**
 * Screen 9 — Emergency EMR & e-Rx closure.
 * Ported from stitch screen 9: vitals capture, emergency medications
 * administered, quick e-prescription, hospital/ambulance transfer flag, and
 * the completion CTA that bills the case and triggers the ledger split.
 */
import { useState } from "react";
import { ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { Screen, Card, PrimaryButton, SectionHeader } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift, api } from "../../src/api";
import { enqueueEmr, pendingEmrCount } from "../../src/offline-emr";
import { stopSosLocationSharing } from "../../src/location-task";

const MEDS = [
  "Tab. Aspirin 300mg (Chewable STAT)",
  "Inj. Pantoprazole 40mg IV",
  "Nebulization (Salbutamol 2.5mg)",
  "IV Normal Saline 500ml",
];

export default function EmergencyEmr() {
  const { requestId } = useLocalSearchParams<{ requestId: string }>();
  const id = Number(requestId);
  const [vitals, setVitals] = useState({ bp: "", pulse: "", spo2: "", temp: "" });
  const [meds, setMeds] = useState<Record<string, boolean>>({});
  const [rx, setRx] = useState("");
  const [transfer, setTransfer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [queuedNote, setQueuedNote] = useState<string | null>(null);

  const buildEmr = () => ({
    vitals: {
      bp: vitals.bp || undefined,
      pulse: vitals.pulse || undefined,
      spo2: vitals.spo2 || undefined,
      temp: vitals.temp || undefined,
    },
    medications: MEDS.filter((m) => meds[m]),
    prescription: rx,
    transferRecommended: transfer,
  });

  /**
   * Save the EMR — online first, durable queue on failure (spec Flow 6.3).
   * The server upserts per case, so a queued replay after connectivity
   * returns is idempotent. The completion CTA below stays honest: billing
   * requires the network, and the home screen keeps the active case
   * available for retry.
   */
  const saveEmr = async (): Promise<boolean> => {
    const res = await api.post(`/api/mobile/doctor/sos/${id}/emr`, buildEmr());
    if (res.ok) return true;
    if (res.status === 0 || res.status >= 500) {
      await enqueueEmr({ requestId: id, payload: buildEmr() });
      setQueuedNote(
        `No connection — EMR saved on device${(await pendingEmrCount()) > 1 ? ` (${await pendingEmrCount()} queued)` : ""} and will sync automatically.`
      );
      return false;
    }
    setError(res.error);
    return false;
  };

  const complete = async () => {
    setBusy(true);
    setError(null);
    // The clinical record goes first — queued offline if needed — then the
    // completion (bill + ledger) which requires connectivity.
    await saveEmr();
    const res = await medswift.completeSos(id);
    setBusy(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    // Case closed — stop the background GPS stream and clear the pointer.
    await stopSosLocationSharing();
    router.dismissAll();
    router.replace("/doctor");
  };

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 40 }} showsVerticalScrollIndicator={false}>
        <View style={styles.headerRow}>
          <Ionicons name="arrow-back" size={22} color={C.onSurface} onPress={() => router.back()} />
          <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display, flex: 1, textAlign: "center" }]}>
            Emergency EMR & e-Rx
          </Text>
          <View style={{ width: 22 }} />
        </View>
        <Text style={[T.bodySm, { color: C.onSurfaceVariant, textAlign: "center" }]}>
          Aarav Mehta (34M) • UHID: MS-84920 • SOS Visit
        </Text>

        {/* Vitals */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Recorded Vitals" />
          <View style={{ flexDirection: "row", gap: S.md }}>
            <TextInput style={styles.vitalInput} placeholder="BP (mmHg)" placeholderTextColor={C.outline} value={vitals.bp} onChangeText={(t) => setVitals((v) => ({ ...v, bp: t }))} />
            <TextInput style={styles.vitalInput} placeholder="Pulse (bpm)" placeholderTextColor={C.outline} value={vitals.pulse} onChangeText={(t) => setVitals((v) => ({ ...v, pulse: t }))} keyboardType="number-pad" />
          </View>
          <View style={{ flexDirection: "row", gap: S.md, marginTop: S.md }}>
            <TextInput style={styles.vitalInput} placeholder="SpO2 (%)" placeholderTextColor={C.outline} value={vitals.spo2} onChangeText={(t) => setVitals((v) => ({ ...v, spo2: t }))} keyboardType="number-pad" />
            <TextInput style={styles.vitalInput} placeholder="Temp (°F)" placeholderTextColor={C.outline} value={vitals.temp} onChangeText={(t) => setVitals((v) => ({ ...v, temp: t }))} keyboardType="numeric" />
          </View>
        </View>

        {/* Medications administered */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Administered Emergency Medication" />
          <Card style={{ gap: S.md }}>
            {MEDS.map((m) => (
              <View key={m} style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                <Text style={[T.bodyMd, { color: C.onSurface, flex: 1 }]}>{m}</Text>
                <Switch
                  value={!!meds[m]}
                  onValueChange={(v) => setMeds((prev) => ({ ...prev, [m]: v }))}
                  trackColor={{ true: C.clinicalTeal, false: C.surfaceContainer }}
                  thumbColor={C.cardBg}
                />
              </View>
            ))}
          </Card>
        </View>

        {/* Quick e-Rx */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Quick e-Prescription (e-Rx)" />
          <TextInput
            value={rx}
            onChangeText={setRx}
            multiline
            placeholder="Search medicine & add sig…"
            placeholderTextColor={C.outline}
            style={styles.rxInput}
          />
        </View>

        {/* Transfer flag */}
        <Card style={{ marginTop: S.xl, flexDirection: "row", alignItems: "center", gap: S.md, borderColor: transfer ? C.sosCrimson : C.outlineVariant }}>
          <View style={{ width: 40, height: 40, borderRadius: R.sm, backgroundColor: C.errorContainer, alignItems: "center", justifyContent: "center" }}>
            <Ionicons name="business" size={20} color={C.onErrorContainer} />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>Recommend Hospital / Ambulance Transfer</Text>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>Triggers priority ER bed & ALS dispatch</Text>
          </View>
          <Switch value={transfer} onValueChange={setTransfer} trackColor={{ true: C.sosCrimson, false: C.surfaceContainer }} thumbColor={C.cardBg} />
        </Card>

        {error ? <Text style={[T.bodySm, { color: C.error, marginTop: S.md, textAlign: "center" }]}>{error}</Text> : null}
        {queuedNote ? <Text style={[T.bodySm, { color: C.success, marginTop: S.md, textAlign: "center" }]}>{queuedNote}</Text> : null}

        <PrimaryButton label={busy ? "Completing…" : "Complete Consultation & Collect ₹899"} icon="checkmark-circle" tone="success" onPress={complete} disabled={busy} style={{ marginTop: S.xl }} />
        <Text style={[T.bodySm, { color: C.outline, textAlign: "center", marginTop: S.md }]}>
          Completion bills the case and triggers the automated owner/doctor ledger split.
        </Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: "row", alignItems: "center" },
  vitalInput: {
    flex: 1,
    borderWidth: 1,
    borderColor: C.outlineVariant,
    borderRadius: R.default,
    backgroundColor: C.cardBg,
    paddingHorizontal: S.md,
    paddingVertical: 10,
    fontSize: 14,
    color: C.onSurface,
  },
  rxInput: {
    borderWidth: 1,
    borderColor: C.outlineVariant,
    borderRadius: R.default,
    backgroundColor: C.cardBg,
    paddingHorizontal: S.md,
    paddingVertical: 10,
    fontSize: 14,
    color: C.onSurface,
    minHeight: 90,
    textAlignVertical: "top",
  },
});
