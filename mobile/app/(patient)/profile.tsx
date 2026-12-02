/**
 * Patient profile & emergency contacts (stitch screen: patient_profile).
 * Emergency contacts are auto-notified on SOS; ABHA id surfaces here.
 */
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, Card, ListRow, SectionHeader, Badge } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { logout } from "../../src/auth";

export default function PatientProfile() {
  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Card style={{ alignItems: "center", paddingVertical: S.xl }}>
          <View style={{ width: 72, height: 72, borderRadius: R.full, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
            <Text style={[T.headlineLg, { color: C.onPrimaryContainer, fontFamily: F.display }]}>AM</Text>
          </View>
          <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display, marginTop: S.md }]}>Aarav Mehta</Text>
          <Text style={[T.labelSm, { color: C.outline, marginTop: 2 }]}>UHID: MS-84920</Text>
          <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 4 }]}>
            34M • Blood Group O+ • +91 98450 84920
          </Text>
        </Card>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Emergency Contacts" action="Auto-notified on SOS" />
          <ListRow
            icon="call"
            iconBg={C.errorContainer}
            iconColor={C.onErrorContainer}
            title="Priya Mehta (Spouse)"
            subtitle="+91 98450 11223"
          />
        </View>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Allergies & Medical Alerts" />
          <Card style={{ flexDirection: "row", gap: S.sm, flexWrap: "wrap" }}>
            <Badge label="Penicillin Allergy" tone="error" />
            <Badge label="Mild Asthma" tone="warn" />
          </Card>
        </View>

        <View style={{ marginTop: S.xl, gap: S.md }}>
          <SectionHeader title="Account & Care" />
          <ListRow icon="home" title="Saved Addresses" subtitle="Home • Palm Grove Apts, Indiranagar" />
          <ListRow icon="shield-checkmark" title="ABHA Health ID" subtitle="91-4820-1193-4421 • Linked" right="Linked" />
          <ListRow icon="card" title="Payment Methods & UPI" subtitle="aarav@okhdfcbank • Default" />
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
