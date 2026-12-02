/**
 * Doctor profile & credentials (stitch screen: doctor_profile).
 * Practice & SOS dispatch settings, payouts & compliance, sign out.
 */
import { ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, Card, ListRow, SectionHeader, Badge } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { logout } from "../../src/auth";

export default function DoctorProfile() {
  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Card style={{ alignItems: "center", paddingVertical: S.xl }}>
          <View style={{ width: 72, height: 72, borderRadius: R.full, backgroundColor: C.secondaryContainer, alignItems: "center", justifyContent: "center" }}>
            <Text style={[T.headlineLg, { color: C.onSecondaryContainer, fontFamily: F.display }]}>VN</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: S.md }}>
            <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display }]}>Dr. Vikram Nair</Text>
            <Ionicons name="checkmark-circle" size={18} color={C.success} />
          </View>
          <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>MD, General Medicine • Reg: KMC-48291</Text>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 4, marginTop: 4 }}>
            <Ionicons name="star" size={12} color="#F59E0B" />
            <Text style={[T.labelSm, { color: C.onSurfaceVariant }]}>4.9 • 312 SOS visits completed</Text>
          </View>
        </Card>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Practice & SOS Dispatch" />
          <View style={{ gap: S.md }}>
            <ListRow icon="business" title="Assigned Clinic Branch" subtitle="Indiranagar OPD • Mon–Sat, 9 AM – 2 PM" />
            <ListRow icon="locate" title="SOS Dispatch Radius" subtitle="1.8 km • Manual accept mode" />
            <ListRow icon="calendar-clear" title="Block Leave / Unavailable Slots" subtitle="Manage blocked OPD hours" />
          </View>
        </View>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Payouts & Compliance" />
          <View style={{ gap: S.md }}>
            <ListRow icon="wallet" title="Bank Settlement Account" subtitle="HDFC Bank •••• 4812 • Daily 11 PM" />
            <ListRow icon="shield-checkmark" title="Indemnity & License" subtitle="Active • Valid through Dec 2027" right="Active" />
          </View>
        </View>

        <View style={{ marginTop: S.xl }}>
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

        <View style={{ marginTop: S.lg, alignItems: "center" }}>
          <Badge label="NMC Verified • ABDM-ready (HPR id on file)" tone="success" />
        </View>
      </ScrollView>
    </Screen>
  );
}
