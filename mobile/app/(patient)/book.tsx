/**
 * Screen 2 — Clinic Appointment Booking.
 * Ported from stitch screen 2, wired to live data:
 *   - directory: GET /api/mobile/patient/doctors
 *   - slots:     GET /api/mobile/patient/available-slots (real schedule +
 *                slot-blocks — the greyed state is simply an absent slot)
 *   - booking:   POST /api/mobile/patient/appointments (the same server
 *                action the web booking page uses — doctors never book;
 *                Invariant A applies to every transport)
 */
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Card, SectionHeader, Chip, PrimaryButton, Badge, StatBlock } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift } from "../../src/api";

const SPECIALTIES = ["General Physician", "Cardiologist", "Pediatrician", "Orthopedics"];

function nextDays(n: number): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    const d = new Date();
    d.setDate(d.getDate() + i);
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

type Doctor = {
  id: number;
  name: string;
  qualification: string | null;
  salutation: string | null;
  city: string | null;
};

export default function BookAppointment() {
  const [doctors, setDoctors] = useState<Doctor[]>([]);
  const [doctor, setDoctor] = useState<Doctor | null>(null);
  const [days] = useState<string[]>(nextDays(5));
  const [day, setDay] = useState(days[0]);
  const [slots, setSlots] = useState<string[]>([]);
  const [slotMessage, setSlotMessage] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [specialty, setSpecialty] = useState(SPECIALTIES[0]);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    (async () => {
      const res = await medswift.patientDoctors();
      if (res.ok && res.data.length) {
        setDoctors(res.data);
        setDoctor(res.data[0]);
      }
    })();
  }, []);

  const loadSlots = useCallback(async () => {
    if (!doctor) return;
    setLoadingSlots(true);
    setSlot(null);
    const res = await medswift.availableSlots(doctor.id, day);
    if (res.ok) {
      const data = res.data as { slots?: string[]; message?: string | null };
      setSlots(data.slots ?? []);
      setSlotMessage(data.message ?? null);
    } else {
      setSlots([]);
      setSlotMessage(res.error);
    }
    setLoadingSlots(false);
  }, [doctor, day]);

  useEffect(() => {
    void loadSlots();
  }, [loadSlots]);

  const book = async () => {
    if (!doctor || !slot) return;
    setBooking(true);
    setError(null);
    const res = await medswift.bookAppointment({ doctorId: doctor.id, date: day, time: slot });
    setBooking(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    Alert.alert("Appointment booked", `${doctor.name} • ${day} at ${slot}. Reception has been notified.`);
    void loadSlots();
  };

  const filtered = doctors.length ? doctors : [];

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Text style={[T.titleMd, { color: C.onSurfaceVariant }]}>Verified MedSwift Clinics</Text>
        <View style={{ flexDirection: "row", alignItems: "center", gap: S.md, marginTop: S.md }}>
          <View style={styles.searchBar}>
            <Ionicons name="search" size={18} color={C.outline} />
            <Text style={[T.bodyMd, { color: C.outline, marginLeft: S.sm }]}>Search doctors & clinics</Text>
          </View>
          <Badge label={`${filtered.length} available`} tone="success" />
        </View>

        <View style={{ flexDirection: "row", gap: S.sm, marginTop: S.md, flexWrap: "wrap" }}>
          {SPECIALTIES.map((s) => (
            <Chip key={s} label={s} active={specialty === s} onPress={() => setSpecialty(s)} />
          ))}
        </View>

        {/* Doctor directory (live) */}
        <View style={{ marginTop: S.xl, gap: S.md }}>
          {filtered.map((d) => (
            <Pressable key={d.id} onPress={() => setDoctor(d)}>
              <Card style={{ borderColor: doctor?.id === d.id ? C.clinicalTeal : C.outlineVariant }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
                  <View style={{ width: 52, height: 52, borderRadius: R.full, backgroundColor: C.secondaryContainer, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name="person" size={26} color={C.onSecondaryContainer} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[T.titleLg, { color: C.onSurface, fontFamily: F.display }]}>{d.name}</Text>
                    <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>{d.qualification ?? "General Physician"}</Text>
                    {d.city ? (
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 }}>
                        <Ionicons name="location" size={12} color={C.clinicalTeal} />
                        <Text style={[T.labelSm, { color: C.clinicalTeal }]}>{d.city}</Text>
                      </View>
                    ) : null}
                  </View>
                  {doctor?.id === d.id ? <Ionicons name="checkmark-circle" size={22} color={C.clinicalTeal} /> : null}
                </View>
              </Card>
            </Pressable>
          ))}
          {filtered.length === 0 ? (
            <Card><Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>No doctors available right now.</Text></Card>
          ) : null}
        </View>

        {/* Live slots for the selected doctor + day */}
        {doctor ? (
          <View style={{ marginTop: S.xl }}>
            <SectionHeader title={`Available Slots — ${doctor.name}`} action="From the doctor's real schedule" />
            <View style={{ flexDirection: "row", gap: S.sm, flexWrap: "wrap" }}>
              {days.map((d) => (
                <Chip key={d} label={d === days[0] ? "Today" : d} active={day === d} onPress={() => setDay(d)} />
              ))}
            </View>
            {loadingSlots ? (
              <Text style={[T.bodySm, { color: C.outline, marginTop: S.md }]}>Loading slots…</Text>
            ) : slots.length ? (
              <View style={styles.slotGrid}>
                {slots.map((t) => (
                  <Pressable key={t} onPress={() => setSlot(t)} style={[styles.slot, slot === t && styles.slotActive]}>
                    <Text style={[T.labelMd, { color: slot === t ? C.onPrimary : C.onSurface, fontFamily: F.bodySemibold }]}>{t}</Text>
                  </Pressable>
                ))}
              </View>
            ) : (
              <Card style={{ marginTop: S.md }}>
                <Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>
                  {slotMessage ?? "No free slots on this day — try another date."}
                </Text>
              </Card>
            )}
          </View>
        ) : null}

        {error ? <Text style={[T.bodySm, { color: C.error, marginTop: S.md, textAlign: "center" }]}>{error}</Text> : null}

        <PrimaryButton
          label={slot ? `Book ${day} · ${slot}` : "Select a slot to book"}
          icon="calendar"
          disabled={!slot || booking}
          onPress={book}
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
  slotGrid: { flexDirection: "row", flexWrap: "wrap", gap: S.sm, marginTop: S.md },
  slot: {
    paddingHorizontal: S.md,
    paddingVertical: 8,
    borderRadius: R.sm,
    backgroundColor: C.primaryContainer,
    borderWidth: 1,
    borderColor: C.clinicalTeal,
  },
  slotActive: { backgroundColor: C.primary },
});
