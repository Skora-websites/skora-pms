/**
 * Screen 1 — Patient Home & One-Tap SOS Dashboard.
 * Ported from stitch screen 1: greeting header, the pulsing one-tap SOS
 * launcher with pickup pin, live clinic token queue, quick actions grid,
 * and specialty chips.
 */
import { useRouter } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Card, SectionHeader, SosPulseRing, ListRow, Chip } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift } from "../../src/api";

const QUICK_ACTIONS = [
  { icon: "calendar" as const, title: "Book Clinic Appointment", sub: "Same-day OPD slots", route: "/(patient)/book" },
  { icon: "document-text" as const, title: "Prescriptions & e-Rx", sub: "Digital Rx & dosage", route: "/(patient)/vault" },
  { icon: "flask" as const, title: "Lab Reports", sub: "CBC, Lipid & panels", route: "/(patient)/vault" },
  { icon: "receipt" as const, title: "Invoices", sub: "GST & visit receipts", route: "/(patient)/vault" },
];

const SPECIALTIES = [
  { icon: "heart" as const, label: "Cardio" },
  { icon: "medkit" as const, label: "General" },
  { icon: "happy" as const, label: "Child" },
  { icon: "body" as const, label: "Ortho" },
];

export default function PatientHome() {
  const router = useRouter();
  const [name, setName] = useState<string | null>(null);
  const [nextVisit, setNextVisit] = useState<{
    doctorName: string | null;
    date: string;
    time: string;
    status: string;
  } | null>(null);

  // Live dashboard payload — the same helpers the web patient dashboard reads.
  const load = useCallback(async () => {
    const res = await medswift.patientHome();
    if (!res.ok) return;
    setName(res.data.greetingName);
    const first = res.data.upcomingAppointments?.[0];
    if (first) {
      setNextVisit({
        doctorName: first.doctorName,
        date: first.date,
        time: first.time,
        status: first.status,
      });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>Good morning,</Text>
            <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display }]}>{name ?? "…"}</Text>
            {nextVisit ? (
              <Text style={[T.labelSm, { color: C.outline, marginTop: 2 }]}>
                Next: {nextVisit.doctorName ?? "Doctor"} • {nextVisit.date} {nextVisit.time}
              </Text>
            ) : null}
          </View>
          <View style={styles.headerIcons}>
            <Ionicons name="notifications-outline" size={22} color={C.onSurfaceVariant} />
            <Ionicons name="search" size={22} color={C.onSurfaceVariant} />
            <Ionicons name="options-outline" size={22} color={C.onSurfaceVariant} />
          </View>
        </View>

        {/* One-tap SOS launcher */}
        <Card style={{ alignItems: "center", paddingVertical: S.xl, marginTop: S.md, borderColor: C.sosCrimson, backgroundColor: C.sosTint }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Ionicons name="alert-circle" size={16} color={C.sosCrimson} />
            <Text style={[T.labelMd, { color: C.sosCrimson, fontFamily: F.bodySemibold }]}>ONE-TAP DISPATCH</Text>
          </View>
          <Text style={[T.headlineLg, { color: C.sosCrimson, fontFamily: F.display, marginTop: 4, letterSpacing: 1 }]}>
            SOS EMERGENCY DOCTOR
          </Text>
          <Pressable onPress={() => router.push("/sos/confirm")} style={{ marginTop: S.lg }}>
            <SosPulseRing />
          </Pressable>
          <View style={styles.pinRow}>
            <Ionicons name="location" size={14} color={C.onSurfaceVariant} />
            <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>Indiranagar 100ft Rd</Text>
          </View>
        </Card>

        {/* Live clinic token queue — the patient's real next visit */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="LIVE CLINIC QUEUE" />
          {nextVisit ? (
            <Card style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
              <View style={{ width: 56, height: 56, borderRadius: R.default, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name="calendar" size={24} color={C.onPrimaryContainer} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>
                  {nextVisit.doctorName ?? "Doctor"} • {nextVisit.time}
                </Text>
                <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>
                  {nextVisit.date} • {nextVisit.status}
                </Text>
              </View>
              <Ionicons name="chevron-forward" size={18} color={C.outline} />
            </Card>
          ) : (
            <Card style={{ paddingVertical: S.lg }}>
              <Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>
                No upcoming visit — book an appointment below.
              </Text>
            </Card>
          )}
        </View>

        {/* Quick actions */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Quick Actions" />
          <View style={{ gap: S.md }}>
            {QUICK_ACTIONS.map((a) => (
              <ListRow key={a.title} icon={a.icon} title={a.title} subtitle={a.sub} onPress={() => router.push(a.route as never)} />
            ))}
          </View>
        </View>

        {/* Specialties */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Top Specialties" action="View all" />
          <View style={{ flexDirection: "row", gap: S.sm }}>
            {SPECIALTIES.map((s) => (
              <Chip key={s.label} label={s.label} icon={s.icon} />
            ))}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: "row", alignItems: "flex-start", paddingTop: 8 },
  headerIcons: { flexDirection: "row", gap: S.lg, paddingTop: 6 },
  pinRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    marginTop: S.md,
    paddingHorizontal: S.md,
    paddingVertical: 6,
    borderRadius: R.full,
    backgroundColor: C.surfaceLow,
  },
});
