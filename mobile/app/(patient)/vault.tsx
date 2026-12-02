/**
 * Screen 5 — Personal Health Vault.
 * Ported from stitch screen 5, wired to live data:
 * GET /api/mobile/patient/records — the patient's real consultation history
 * (diagnosis, medications). The stitch mock showed vitals tiles; the real
 * consultations payload carries diagnosis + medications, so the cards render
 * those — same layout, real content.
 */
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Card, Badge, PrimaryButton } from "../../src/components";
import { colors as C, spacing as S, type as T, fontFamily as F } from "../../src/theme";
import { medswift } from "../../src/api";

type Record_ = {
  id: number;
  consultationDate: string | null;
  diagnosisNote: string | null;
  symptomsNote: string | null;
  doctorName: string | null;
  medications: Array<{ id?: number; name?: string } | string>;
};

const FILTERS = ["All Visits", "Clinic OPD", "SOS Emergency"] as const;

export default function HealthVault() {
  const [records, setRecords] = useState<Record_[]>([]);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>("All Visits");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await medswift.patientRecords();
    if (res.ok) setRecords(res.data);
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const shown = records;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Text style={[T.titleMd, { color: C.onSurfaceVariant }]}>e-Rx, Diagnosis & Invoices</Text>
        <Text style={[T.labelSm, { color: C.outline, marginTop: 2 }]}>Your live consultation history</Text>

        <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.md, flexWrap: "wrap" }}>
          {FILTERS.map((f) => (
            <Text
              key={f}
              onPress={() => setFilter(f)}
              style={[
                T.labelMd,
                {
                  color: filter === f ? C.onPrimaryContainer : C.onSurfaceVariant,
                  fontFamily: F.bodySemibold,
                  paddingHorizontal: S.md,
                  paddingVertical: 6,
                  borderRadius: 999,
                  overflow: "hidden",
                  backgroundColor: filter === f ? C.primaryContainer : C.surfaceLow,
                  borderWidth: 1,
                  borderColor: filter === f ? C.clinicalTeal : C.outlineVariant,
                },
              ]}
            >
              {f}
            </Text>
          ))}
        </View>

        {loading ? (
          <Card style={{ marginTop: S.lg }}><Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>Loading your records…</Text></Card>
        ) : shown.length === 0 ? (
          <Card style={{ marginTop: S.lg }}>
            <Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>
              No consultations yet — your visit history will appear here.
            </Text>
          </Card>
        ) : (
          shown.map((r) => (
            <Card key={r.id} style={{ marginTop: S.lg }}>
              <Text style={[T.labelMd, { color: C.onSurfaceVariant }]}>{r.consultationDate ?? "—"}</Text>
              <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display, marginTop: 2 }]}>{r.doctorName ?? "Doctor"}</Text>
              {r.symptomsNote ? <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]} numberOfLines={2}>{r.symptomsNote}</Text> : null}
              <View style={{ marginTop: S.sm }}>
                <Badge label="Consultation" tone="info" />
              </View>
              {r.diagnosisNote ? (
                <View style={{ marginTop: S.md }}>
                  <Text style={[T.labelSm, { color: C.onSurfaceVariant }]}>DIAGNOSIS</Text>
                  <Text style={[T.bodyMd, { color: C.onSurface, marginTop: 2 }]}>{r.diagnosisNote}</Text>
                </View>
              ) : null}
              {r.medications.length ? (
                <View style={{ marginTop: S.md }}>
                  <Text style={[T.labelSm, { color: C.onSurfaceVariant }]}>MEDICATIONS</Text>
                  {r.medications.slice(0, 4).map((m, i) => (
                    <Text key={i} style={[T.bodySm, { color: C.onSurface, marginTop: 2 }]}>
                      • {typeof m === "string" ? m : m.name}
                    </Text>
                  ))}
                </View>
              ) : null}
              <View style={styles.actionsRow}>
                <PrimaryButton label="Prescription PDF" icon="download" tone="outline" style={{ flex: 1, paddingVertical: 10 }} />
                <PrimaryButton label="GST Invoice" icon="receipt" style={{ flex: 1, paddingVertical: 10 }} />
              </View>
            </Card>
          ))
        )}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  actionsRow: { flexDirection: "row", gap: S.md, marginTop: S.lg },
});
