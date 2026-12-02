/**
 * Patient profile & emergency contacts (stitch screen: patient_profile).
 * Live data: session identity, GET /api/mobile/patient/emergency-contacts,
 * GET /api/mobile/patient/medical-profile (allergies, blood group).
 */
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, Card, ListRow, SectionHeader, Badge } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { logout, whoAmI } from "../../src/auth";
import { medswift } from "../../src/api";

export default function PatientProfile() {
  const [name, setName] = useState<string | null>(null);
  const [contacts, setContacts] = useState<Array<{ id: number; name: string; phone: string; relationship?: string | null }>>([]);
  const [allergies, setAllergies] = useState<string[]>([]);
  const [bloodGroup, setBloodGroup] = useState<string | null>(null);

  const load = useCallback(async () => {
    const me = await whoAmI();
    if (me) setName(me.name);
    const [ec, mp] = await Promise.all([medswift.emergencyContacts(), medswift.medicalProfile()]);
    if (ec.ok) setContacts(ec.data.contacts ?? []);
    if (mp.ok && mp.data) {
      setAllergies(Array.isArray(mp.data.allergies) ? mp.data.allergies : []);
      setBloodGroup(mp.data.bloodGroup ?? null);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Card style={{ alignItems: "center", paddingVertical: S.xl }}>
          <View style={{ width: 72, height: 72, borderRadius: R.full, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
            <Text style={[T.headlineLg, { color: C.onPrimaryContainer, fontFamily: F.display }]}>
              {(name ?? "P").split(" ").map((p) => p[0]?.toUpperCase()).join(".").slice(0, 4)}
            </Text>
          </View>
          <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display, marginTop: S.md }]}>{name ?? "…"}</Text>
          {bloodGroup ? <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 4 }]}>Blood Group {bloodGroup}</Text> : null}
        </Card>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Emergency Contacts" action="Auto-notified on SOS" />
          {contacts.length ? (
            <View style={{ gap: S.md }}>
              {contacts.map((c) => (
                <ListRow
                  key={c.id}
                  icon="call"
                  iconBg={C.errorContainer}
                  iconColor={C.onErrorContainer}
                  title={c.relationship ? `${c.name} (${c.relationship})` : c.name}
                  subtitle={c.phone}
                />
              ))}
            </View>
          ) : (
            <Card><Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>No emergency contacts added yet.</Text></Card>
          )}
        </View>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Allergies & Medical Alerts" />
          <Card style={{ flexDirection: "row", gap: S.sm, flexWrap: "wrap" }}>
            {allergies.length ? (
              allergies.map((a) => <Badge key={a} label={a} tone="error" />)
            ) : (
              <Text style={[T.bodySm, { color: C.outline }]}>No allergies on file.</Text>
            )}
          </Card>
        </View>

        <View style={{ marginTop: S.xl, gap: S.md }}>
          <SectionHeader title="Account & Care" />
          <ListRow icon="home" title="Saved Addresses" subtitle="Managed on the web portal" />
          <ListRow icon="shield-checkmark" title="ABHA Health ID" subtitle="Linking arrives with ABDM Phase 1 (ADR 002)" />
          <ListRow icon="card" title="Payment Methods & UPI" subtitle="Managed on the web portal" />
          <ListRow
            icon="log-out"
            title="Sign Out"
            iconBg={C.errorContainer}
            iconColor={C.onErrorContainer}
            onPress={async () => {
              await logout();
              router.replace("/login");
            }}
          />
        </View>
      </ScrollView>
    </Screen>
  );
}
