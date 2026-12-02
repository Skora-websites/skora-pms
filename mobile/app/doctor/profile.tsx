/**
 * Doctor profile & credentials (stitch screen: doctor_profile).
 * Live data: GET /api/mobile/doctor/profile — the doctor's own user row
 * (name, qualification, registration number, HPR id).
 */
import { useCallback, useEffect, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { Screen, Card, ListRow, SectionHeader, Badge } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { logout } from "../../src/auth";
import { medswift } from "../../src/api";

export default function DoctorProfile() {
  const [profile, setProfile] = useState<{
    name: string;
    qualification: string | null;
    registrationNumber: string | null;
    email?: string | null;
    phone?: string | null;
    hprId?: string | null;
  } | null>(null);

  const load = useCallback(async () => {
    const res = await medswift.doctorProfile();
    if (res.ok) setProfile(res.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const initials = (profile?.name ?? "D")
    .split(" ")
    .map((p) => p[0]?.toUpperCase())
    .join("")
    .slice(0, 2);

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Card style={{ alignItems: "center", paddingVertical: S.xl }}>
          <View style={{ width: 72, height: 72, borderRadius: R.full, backgroundColor: C.secondaryContainer, alignItems: "center", justifyContent: "center" }}>
            <Text style={[T.headlineLg, { color: C.onSecondaryContainer, fontFamily: F.display }]}>{initials}</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, marginTop: S.md }}>
            <Text style={[T.headlineMd, { color: C.onSurface, fontFamily: F.display }]}>{profile?.name ?? "Doctor"}</Text>
            <Ionicons name="checkmark-circle" size={18} color={C.success} />
          </View>
          <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2, textAlign: "center" }]}>
            {profile?.qualification ?? ""}
            {profile?.registrationNumber ? ` • Reg: ${profile.registrationNumber}` : ""}
          </Text>
        </Card>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Practice & SOS Dispatch" />
          <View style={{ gap: S.md }}>
            <ListRow icon="business" title="Assigned Clinic Branch" subtitle="Managed by reception on the web portal" />
            <ListRow icon="locate" title="SOS Dispatch Radius" subtitle="Set by the business owner (Admin → SOS pricing)" />
            <ListRow icon="calendar-clear" title="Block Leave / Unavailable Slots" subtitle="Manage blocked OPD hours" />
          </View>
        </View>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Payouts & Compliance" />
          <View style={{ gap: S.md }}>
            <ListRow icon="wallet" title="Bank Settlement Account" subtitle="Managed on the web portal • Daily 11 PM" />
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
          <Badge label={profile?.hprId ? `HPR: ${profile.hprId}` : "ABDM-ready (HPR id pending)"} tone="success" />
        </View>
      </ScrollView>
    </Screen>
  );
}
