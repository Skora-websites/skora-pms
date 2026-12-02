/**
 * Screen 6 — Doctor Home & SOS Duty Toggle.
 * Ported from stitch screen 6: NMC-verified header, the OFFLINE ↔ ONLINE SOS
 * switch (single-active-device binding server-side), today's SOS earnings,
 * and the READ-ONLY clinic queue — doctors never book or edit appointments
 * (Invariant A); the lock note is part of the design.
 * Live feed: GET /api/mobile/doctor/sos/feed (offers + active case).
 */
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, Card, SectionHeader, Badge, PrimaryButton } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift, type DoctorFeed } from "../../src/api";
import { startSosLocationSharing, stopSosLocationSharing, setOnDuty as setOnDutyPersisted } from "../../src/location-task";

type QueueRow = { id: number; time: string; patient: string; status: string };

export default function DoctorHome() {
  const [onDuty, setOnDuty] = useState(false);
  const [feed, setFeed] = useState<DoctorFeed | null>(null);
  const [doctorName, setDoctorName] = useState<string | null>(null);
  const [queue, setQueue] = useState<QueueRow[]>([]);

  const poll = useCallback(async () => {
    const res = await medswift.doctorFeed();
    if (res.ok) setFeed(res.data);
  }, []);

  // The read-only OPD queue — the doctor's real schedule for today, from the
  // same helper the web dashboard reads. Doctors never edit it (Invariant A).
  const loadQueue = useCallback(async () => {
    const res = await medswift.doctorHome();
    if (!res.ok) return;
    setDoctorName(res.data.greetingName);
    setQueue(
      (res.data.todaysAppointments ?? []).map((a) => ({
        id: a.id,
        time: a.time,
        patient: a.patientName ?? a.patientString ?? "Patient",
        status: a.status,
      }))
    );
  }, []);

  useEffect(() => {
    void poll();
    void loadQueue();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [poll, loadQueue]);

  // Duty toggle: start the background GPS task while online (spec Flow 2 —
  // the 4-second ping cadence streams to /api/mobile/doctor/sos/location).
  const toggleDuty = async (value: boolean) => {
    setOnDuty(value);
    await setOnDutyPersisted(value);
    if (value) {
      await startSosLocationSharing();
    } else {
      await stopSosLocationSharing();
    }
  };

  const active = feed?.active;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        {/* Header */}
        <View style={styles.headerRow}>
          <View style={{ flex: 1 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display }]}>{doctorName ?? "Doctor"}</Text>
              <Ionicons name="checkmark-circle" size={18} color={C.success} />
            </View>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>MD, General Medicine • NMC Verified</Text>
          </View>
          <Ionicons name="calendar-clear" size={22} color={C.onSurfaceVariant} />
        </View>

        {/* Duty toggle card */}
        <Card style={{ marginTop: S.lg, borderColor: onDuty ? C.liveEmerald : C.outlineVariant }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
            <View style={{ flex: 1 }}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                <Ionicons name="locate" size={14} color={onDuty ? C.liveEmerald : C.outline} />
                <Text style={[T.labelMd, { color: onDuty ? C.liveEmerald : C.outline, fontFamily: F.bodySemibold }]}>
                  {onDuty ? "LIVE GPS ACTIVE • 1.8 KM RADIUS" : "OFFLINE"}
                </Text>
              </View>
              <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display, marginTop: 4 }]}>
                SOS: ₹2,160 today
              </Text>
            </View>
            <Text style={[T.labelSm, { color: C.outline, marginRight: S.sm }]}>OFFLINE</Text>
            <Switch
              value={onDuty}
              onValueChange={toggleDuty}
              trackColor={{ true: C.liveEmerald, false: C.surfaceContainer }}
              thumbColor={C.cardBg}
            />
            <Text style={[T.labelSm, { color: C.liveEmerald, marginLeft: S.sm }]}>ONLINE</Text>
          </View>
        </Card>

        {/* Incoming offer / active case */}
        {feed?.offers?.length ? (
          <Card style={{ marginTop: S.md, borderColor: C.sosCrimson, backgroundColor: C.sosTint }}>
            <Text style={[T.labelMd, { color: C.sosCrimson, fontFamily: F.bodySemibold }]}>INCOMING SOS DISPATCH</Text>
            <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display, marginTop: 2 }]}>
              {feed.offers[0].complaint ?? "Emergency"}
            </Text>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>
              {feed.offers[0].distanceKm ?? "—"} km • {feed.offers[0].patient}
            </Text>
            <PrimaryButton label="View & Accept" icon="alert-circle" tone="sos" onPress={() => router.push(`/doctor/alert?requestId=${feed.offers[0].requestId}`)} style={{ marginTop: S.md }} />
          </Card>
        ) : null}
        {active ? (
          <Card style={{ marginTop: S.md, borderColor: C.liveEmerald }}>
            <Badge label="ACTIVE CASE" tone="success" />
            <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display, marginTop: S.sm }]}>{active.patient}</Text>
            <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>
              {active.complaint ?? "Emergency"} • {active.distanceKm ?? "—"} km
            </Text>
            <PrimaryButton
              label={active.arrived ? "Open EMR & complete" : "Navigate to patient"}
              icon="navigate"
              onPress={() => router.push(active.arrived ? `/doctor/emr?requestId=${active.requestId}` : `/doctor/navigation?requestId=${active.requestId}`)}
              style={{ marginTop: S.md }}
            />
          </Card>
        ) : null}

        {/* Read-only OPD queue */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Today's Scheduled Clinic Queue" />
          <Card style={{ backgroundColor: C.surfaceLow, marginBottom: S.md, flexDirection: "row", alignItems: "center", gap: 6 }}>
            <Ionicons name="lock-closed" size={14} color={C.outline} />
            <Text style={[T.labelSm, { color: C.outline }]}>Managed by Reception & Patients — read-only for doctors</Text>
          </Card>
          <View style={{ gap: S.md }}>
            {queue.length ? (
              queue.map((q) => (
                <Card key={q.id} style={{ flexDirection: "row", alignItems: "center", gap: S.md, padding: S.md }}>
                  <View style={{ width: 48, height: 48, borderRadius: R.sm, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
                    <Text style={[T.labelSm, { color: C.onPrimaryContainer }]}>TIME</Text>
                    <Text style={[T.monoSm, { color: C.onPrimaryContainer, fontFamily: F.mono }]}>{q.time}</Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>{q.patient}</Text>
                  </View>
                  <Badge label={q.status} tone={q.status === "checked_in" || q.status === "checked-in" ? "success" : "warn"} />
                  <Ionicons name="ban" size={16} color={C.outline} />
                </Card>
              ))
            ) : (
              <Card><Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>No appointments scheduled for today.</Text></Card>
            )}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerRow: { flexDirection: "row", alignItems: "flex-start", paddingTop: 8 },
});
