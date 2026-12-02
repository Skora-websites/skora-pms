/**
 * Screen 10 — Doctor Earnings & Split Ledger.
 * Ported from stitch screen 10: weekly payout cards (OPD 15% / SOS 20%
 * platform splits — the ledger_transactions engine), and the recent payout
 * list with settled status.
 */
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Card, SectionHeader, Badge } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";

const PAYOUT_CARDS = [
  {
    icon: "business" as const,
    title: "Clinic OPD Payouts",
    trips: "25 visits",
    gross: "₹12,500",
    platformLabel: "Platform (15%)",
    platform: "-₹1,875",
    net: "₹10,625",
  },
  {
    icon: "alert-circle" as const,
    title: "SOS Emergency Payouts",
    trips: "10 trips",
    gross: "₹8,990",
    platformLabel: "Platform (20%)",
    platform: "-₹1,798",
    net: "₹7,192",
  },
];

const RECENT = [
  { kind: "SOS", patient: "Aarav Mehta", when: "Today, 02:30 PM • Gross ₹899", net: "+₹720" },
  { kind: "OPD", patient: "Rohan Verma", when: "Today, 11:15 AM • Gross ₹500", net: "+₹425" },
  { kind: "SOS", patient: "Kavita Rao", when: "Yesterday, 09:40 PM • Gross ₹899", net: "+₹720" },
];

export default function DoctorEarnings() {
  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Text style={[T.titleMd, { color: C.onSurfaceVariant }]}>Current Week • Auto-settled daily at 11 PM</Text>

        {PAYOUT_CARDS.map((c) => (
          <Card key={c.title} style={{ marginTop: S.lg }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
              <View style={{ width: 40, height: 40, borderRadius: R.sm, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
                <Ionicons name={c.icon} size={20} color={C.onPrimaryContainer} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>{c.title}</Text>
                <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>{c.trips}</Text>
              </View>
            </View>
            <View style={styles.moneyRow}>
              <Text style={[T.bodyMd, { color: C.onSurfaceVariant }]}>Gross Fee</Text>
              <Text style={[T.bodyMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>{c.gross}</Text>
            </View>
            <View style={styles.moneyRow}>
              <Text style={[T.bodyMd, { color: C.onSurfaceVariant }]}>{c.platformLabel}</Text>
              <Text style={[T.bodyMd, { color: C.error, fontFamily: F.bodySemibold }]}>{c.platform}</Text>
            </View>
            <View style={[styles.moneyRow, { borderTopWidth: 1, borderTopColor: C.outlineVariant, paddingTop: S.md, marginTop: S.sm }]}>
              <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.display }]}>Net Settled</Text>
              <Text style={[T.headlineMd, { color: C.success, fontFamily: F.display }]}>{c.net}</Text>
            </View>
          </Card>
        ))}

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Recent Trip & Visit Payouts" />
          <View style={{ gap: S.md }}>
            {RECENT.map((r) => (
              <Card key={r.patient} style={{ flexDirection: "row", alignItems: "center", gap: S.md, padding: S.md }}>
                <View style={{ width: 44, height: 44, borderRadius: R.sm, backgroundColor: r.kind === "SOS" ? C.errorContainer : C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
                  <Text style={[T.labelSm, { color: r.kind === "SOS" ? C.onErrorContainer : C.onPrimaryContainer, fontFamily: F.bodySemibold }]}>{r.kind}</Text>
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>{r.patient}</Text>
                  <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>{r.when}</Text>
                </View>
                <View style={{ alignItems: "flex-end", gap: 4 }}>
                  <Text style={[T.titleMd, { color: C.success, fontFamily: F.bodySemibold }]}>{r.net}</Text>
                  <Badge label="Settled" tone="success" />
                </View>
              </Card>
            ))}
          </View>
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  moneyRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4, marginTop: S.sm },
});
