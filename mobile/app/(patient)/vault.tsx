/**
 * Screen 5 — Personal Health Vault.
 * Ported from stitch screen 5: filter chips (All / Clinic OPD / SOS), visit
 * cards with vitals grid and prescription/invoice actions.
 */
import { useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Card, Badge, VitalTile, PrimaryButton } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";

type Visit = {
  date: string;
  doctor: string;
  context: string;
  kind: "OPD" | "SOS";
  vitals: { bp: string; spo2: string; pulse: string; temp: string };
};

const VISITS: Visit[] = [
  {
    date: "28 Nov 2026 • 10:40 AM",
    doctor: "Dr. Ananya Sharma",
    context: "General Physician • Indiranagar Clinic",
    kind: "OPD",
    vitals: { bp: "BP 118/76", spo2: "SpO2 99%", pulse: "Pulse 76 bpm", temp: "Temp 99.4°F" },
  },
  {
    date: "14 Oct 2026 • 11:25 PM",
    doctor: "Dr. Vikram Nair",
    context: "MD, General Medicine • Home Visit",
    kind: "SOS",
    vitals: { bp: "BP 134/86", spo2: "SpO2 97%", pulse: "Pulse 94 bpm", temp: "Temp 102.1°F" },
  },
];

const FILTERS = ["All Visits", "Clinic OPD", "SOS Emergency"] as const;

export default function HealthVault() {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All Visits");
  const shown = VISITS.filter((v) =>
    filter === "All Visits" ? true : filter === "Clinic OPD" ? v.kind === "OPD" : v.kind === "SOS"
  );

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Text style={[T.titleMd, { color: C.onSurfaceVariant }]}>e-Rx, Vitals & GST Invoices</Text>
        <Text style={[T.labelSm, { color: C.outline, marginTop: 2 }]}>UHID: MS-84920</Text>

        <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.md }}>
          {FILTERS.map((f) => (
            <Badge key={f} label={f} tone={filter === f ? "info" : "warn"} />
          ))}
        </View>
        {/* Tap targets for the filter badges */}
        <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.sm }}>
          {FILTERS.map((f) => (
            <Text
              key={f}
              onPress={() => setFilter(f)}
              style={[T.labelSm, { color: filter === f ? C.primary : C.outline, fontFamily: F.bodySemibold }]}
            >
              {f === "All Visits" ? "all" : f === "Clinic OPD" ? "opd" : "sos"} filter
            </Text>
          ))}
        </View>

        {shown.map((v) => (
          <Card key={v.date} style={{ marginTop: S.lg }}>
            <Text style={[T.labelMd, { color: C.onSurfaceVariant }]}>{v.date}</Text>
            <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display, marginTop: 2 }]}>{v.doctor}</Text>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>{v.context}</Text>
            <View style={{ marginTop: S.sm }}>
              <Badge label={v.kind === "OPD" ? "Clinic OPD" : "SOS Emergency"} tone={v.kind === "OPD" ? "info" : "error"} />
            </View>
            <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.md }}>
              <VitalTile label="Blood Pressure" value={v.vitals.bp} />
              <VitalTile label="Oxygen" value={v.vitals.spo2} />
            </View>
            <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.sm }}>
              <VitalTile label="Pulse" value={v.vitals.pulse} />
              <VitalTile label="Temperature" value={v.vitals.temp} />
            </View>
            <View style={styles.actionsRow}>
              <PrimaryButton label="Prescription PDF" icon="download" tone="outline" style={{ flex: 1, paddingVertical: 10 }} />
              <PrimaryButton label="GST Invoice" icon="receipt" style={{ flex: 1, paddingVertical: 10 }} />
            </View>
          </Card>
        ))}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actionsRow: { flexDirection: "row", gap: S.md, marginTop: S.lg },
});
