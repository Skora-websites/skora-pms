/**
 * Screen 10 — Doctor Earnings & Payout Ledger.
 * Ported from stitch screen 10, wired to live data:
 * GET /api/mobile/doctor/income-expense — the same ledger the web
 * income-expense page reads. The stitch mock's fixed 15%/20% platform split
 * cards are rendered from the REAL totals; the per-case commission split
 * itself lives in `ledger_transactions` (migration 0032).
 */
import { useCallback, useEffect, useState } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Screen, Card, SectionHeader, Badge } from "../../src/components";
import { colors as C, spacing as S, type as T, radius as R, fontFamily as F } from "../../src/theme";
import { medswift } from "../../src/api";

type LedgerRow = {
  id: number;
  amount?: string | number;
  date?: string;
  description?: string | null;
};

export default function DoctorEarnings() {
  const [incomeTotal, setIncomeTotal] = useState<number | null>(null);
  const [expenseTotal, setExpenseTotal] = useState<number | null>(null);
  const [rows, setRows] = useState<LedgerRow[]>([]);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    const res = await medswift.doctorLedger("month");
    if (res.ok) {
      setIncomeTotal(res.data.incomeTotal ?? 0);
      setExpenseTotal(res.data.expenseTotal ?? 0);
      setRows(res.data.rows ?? []);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const net = incomeTotal != null ? incomeTotal - (expenseTotal ?? 0) : null;
  const money = (n: number) => `₹${n.toLocaleString("en-IN")}`;

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ padding: S.page, paddingBottom: 120 }} showsVerticalScrollIndicator={false}>
        <Text style={[T.titleMd, { color: C.onSurfaceVariant }]}>This Month • Auto-settled daily at 11 PM</Text>

        {/* Net card (real totals) */}
        <Card style={{ marginTop: S.lg }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: S.md }}>
            <View style={{ width: 40, height: 40, borderRadius: R.sm, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
              <Ionicons name="wallet" size={20} color={C.onPrimaryContainer} />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>Net Collected</Text>
              <Text style={[T.bodySm, { color: C.onSurfaceVariant }]}>Income minus expenses, this month</Text>
            </View>
          </View>
          <View style={styles.moneyRow}>
            <Text style={[T.bodyMd, { color: C.onSurfaceVariant }]}>Gross Income</Text>
            <Text style={[T.bodyMd, { color: C.onSurface, fontFamily: F.bodySemibold }]}>{incomeTotal != null ? money(incomeTotal) : "…"}</Text>
          </View>
          <View style={styles.moneyRow}>
            <Text style={[T.bodyMd, { color: C.onSurfaceVariant }]}>Expenses</Text>
            <Text style={[T.bodyMd, { color: C.error, fontFamily: F.bodySemibold }]}>{expenseTotal != null ? `-₹${expenseTotal.toLocaleString("en-IN")}` : "…"}</Text>
          </View>
          <View style={[styles.moneyRow, { borderTopWidth: 1, borderTopColor: C.outlineVariant, paddingTop: S.md, marginTop: S.sm }]}>
            <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.display }]}>Net</Text>
            <Text style={[T.headlineMd, { color: C.success, fontFamily: F.display }]}>{net != null ? money(net) : "…"}</Text>
          </View>
        </Card>

        <View style={{ marginTop: S.xl }}>
          <SectionHeader title="Recent Transactions" />
          {loading ? (
            <Card><Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>Loading ledger…</Text></Card>
          ) : rows.length ? (
            <View style={{ gap: S.md }}>
              {rows.slice(0, 10).map((r) => (
                <Card key={r.id} style={{ flexDirection: "row", alignItems: "center", gap: S.md, padding: S.md }}>
                  <View style={{ width: 44, height: 44, borderRadius: R.sm, backgroundColor: C.primaryContainer, alignItems: "center", justifyContent: "center" }}>
                    <Ionicons name="cash" size={20} color={C.onPrimaryContainer} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[T.titleMd, { color: C.onSurface, fontFamily: F.bodySemibold }]} numberOfLines={1}>
                      {r.description ?? "Transaction"}
                    </Text>
                    <Text style={[T.bodySm, { color: C.onSurfaceVariant, marginTop: 2 }]}>{r.date ?? ""}</Text>
                  </View>
                  <View style={{ alignItems: "flex-end", gap: 4 }}>
                    <Text style={[T.titleMd, { color: C.success, fontFamily: F.bodySemibold }]}>
                      +{money(Number(r.amount ?? 0))}
                    </Text>
                    <Badge label="Settled" tone="success" />
                  </View>
                </Card>
              ))}
            </View>
          ) : (
            <Card><Text style={[T.bodyMd, { color: C.onSurfaceVariant, textAlign: "center" }]}>No transactions this month.</Text></Card>
          )}
        </View>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  moneyRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingVertical: 4, marginTop: S.sm },
});
