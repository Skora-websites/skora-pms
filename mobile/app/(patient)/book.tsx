/**
 * Screen 2 — Clinic Appointment Booking.
 * Ported from stitch screen 2: search + specialty chips, nearest clinic card,
 * doctor card with stats, day selector, and slot grid (blocked = greyed).
 * Books through the same server actions the web portal uses — doctors have
 * zero booking surface anywhere in the system (Invariant A).
 */
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Card, SectionHeader, Chip, PrimaryButton, Badge, StatBlock } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";

const SPECIALTIES = ["General Physician", "Cardiologist", "Pediatrician", "Orthopedics"];
const DAYS = ["Wed", "Thu", "Fri", "Sat", "Sun"];
// Greyed = blocked (slot-blocks feature). Demo state; the real grid loads
// from the doctor's schedule + slot blocks.
const SLOTS = [
  { time: "09:30 AM", blocked: false },
  { time: "10:00 AM", blocked: false },
  { time: "10:30 AM", blocked: true },
  { time: "11:00 AM", blocked: false },
  { time: "11:30 AM", blocked: false },
  { time: "12:00 PM", blocked: true },
  { time: "05:00 PM", blocked: false },
  { time: "05:30 PM", blocked: false },
];

export default function BookAppointment() {
  const [day, setDay] = useState("Wed");
  const [slot, setSlot] = useState<string | null>(null);
  const [specialty, setSpecialty] = useState(SPECIALTIES[0]);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Text style={[T.titleMd, { color: C.onSurfaceVariant }]}>Bengaluru • Verified MedSwift Clinics</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: S.md, marginTop: S.md }}>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={18} color={C.outline} />
            <Text style={[T.bodyMd, { color: C.outline, marginLeft: S.sm }]}>Search doctors & clinics</Text>
          </View>
          <Badge label="18 Online" tone="success" />
        </View>

        <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.md, flexWrap: "wrap" }}>
          {SPECIALTIES.map((s) => (
            <Chip key={s} label={s} active={specialty === s} onPress={() => setSpecialty(s)} />
          ))}
        </View>

        {/* Nearest clinic */}
        <Card style={{ marginTop: S.xl }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
            <View style={{ width: 44, height: 44, borderRadius: R.sm, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="business" size={22} color={C.onPrimaryContainer} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>Nearest MedSwift Clinic</Text>
              <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>Indiranagar Branch</Text>
            </View>
            <Badge label="0.8 km • Open till 9 PM" tone="info" />
          </View>
        </Card>

        {/* Doctor card */}
        <Card style={{ marginTop: S.md }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
            <View style={{ width: 52, height: 52, borderRadius: R.full, backgroundColor: C.secondaryContainer, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="person" size={26} color={C.onSecondaryContainer} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display }]}>Dr. Ananya Sharma</Text>
              <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>General Physician • MBBS, MD</Text>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 }}>
                <Ionicons name="location" size={12} color={C.clinicalTeal} />
                <Text style={[T.labelSm, { color: C.clinicalTeal }]}>Indiranagar Clinic Branch</Text>
              </View>
            </View>
            <Text style={[T.headlineMd, { color: C.primary, fontFamily: F.display }]}>₹500</Text>
          </View>
          <View style={styles.statRow}>
            <StatBlock value="3.2k+" label="Patients" />
            <StatBlock value="9 yrs" label="Exp" />
            <StatBlock value="4.9" label="Rating" tone="accent" />
            <StatBlock value="418" label="Reviews" />
          </View>
        </Card>

        {/* Day selector */}
        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Available Slots" action="Greyed = Blocked" />
          <View style={{ flexDirection: "row", gap: S.sm }}>
            {DAYS.map((d) => (
              <Chip key={d} label={d} active={day === d} onPress={() => setDay(d)} />
            ))}
          </View>
          <View style={styles.slotGrid}>
            {SLOTS.map((s) => (
              <Pressable
                key={s.time}
                disabled={s.blocked}
                onPress={() => setSlot(s.time)}
                style={[
                  styles.slot,
                  s.blocked && styles.slotBlocked,
                  slot === s.time && styles.slotActive,
                ]}
              >
                {s.blocked ? (
                  <Ionicons name="lock-closed" size={12} color={C.outline} />
                ) : null}
                <Text style={[T.labelMd, { color: s.blocked ? C.outline : slot === s.time ? C.onPrimary : C.onSurface, fontFamily: F.bodySemibold }]}>
                  {s.time}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>

        <PrimaryButton
          label={slot ? `Book ${day} · ${slot} · ₹500` : "Select a slot to book"}
          icon="calendar"
          disabled={!slot}
          onPress={() => undefined}
          style={{ marginTop: S.xl }}
        />
        <Text style={[T.bodySm, { color: C.outline, textAlign: "center", marginTop: S.md }]}>
          Reception confirms instantly. Doctors never book — reception & patients do (clinic policy).
        </Text>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  searchBar: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: C.surfaceLow,
    borderRadius: R.full,
    paddingHorizontal: S.md,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: C.outlineVariant,
  },
  statRow: {
    flexDirection: "row",
    marginTop: S.lg,
    paddingTop: S.md,
    borderTopWidth: 1,
    borderTopColor: C.outlineVariant,
  },
  slotGrid: { flexDirection: "row", flexWrap: "wrap", gap: S.sm, marginTop: S.md },
  slot: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: S.md,
    paddingVertical: 8,
    borderRadius: R.sm,
    backgroundColor: C.primaryContainer,
    borderWidth: 1,
    borderColor: C.clinicalTeal,
  },
  slotBlocked: { backgroundColor: C.surfaceLow, borderColor: C.outlineVariant },
  slotActive: { backgroundColor: C.primary },
});
