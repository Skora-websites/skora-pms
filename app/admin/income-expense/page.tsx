import type { Metadata } from "next";
import { ReceiptText, TrendingDown } from "lucide-react";
import { requireAdminTier } from "@/lib/auth/guard";
import { getBusinessScope } from "@/lib/auth/scope";
import { getTransactions } from "@/lib/queries/doctor";
import { PageHeader, EmptyState } from "@/components/ui/dashboard-ui";
import { TransactionForm } from "@/app/doctor/income-expense/transaction-form";
import { TransactionRowActions } from "@/app/doctor/income-expense/transaction-row-actions";
import { CategoryManager } from "@/app/doctor/income-expense/category-manager";
import { formatDate, formatINR } from "@/lib/utils";

export const metadata: Metadata = { title: "Expenses · Business" };
export const dynamic = "force-dynamic";

/**
 * Admin-tier Expenses (billing audit §7.2): expense entry + category
 * management across the whole business. The former Income & Expense ledger is
 * expenses-only — legacy income entries remain readable below in a read-only
 * section so no historical data is lost. The shared doctor actions enforce
 * the write scope server-side.
 */
export default async function AdminIncomeExpensePage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string }>;
}) {
  await requireAdminTier("/admin/income-expense");
  const scope = await getBusinessScope();
  const { period } = await searchParams;
  const safePeriod = period === "month" || period === "last_month" ? period : "all";

  const { rows, expenseTotal, incomeTotal, expenseTypes } = await getTransactions(
    scope.doctorIds,
    safePeriod,
    { page: 1, pageSize: 50 }
  );

  const expenses = rows.filter((t) => t.type === 2);
  const legacyIncome = rows.filter((t) => t.type === 1);

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle="Clinic expenses across every clinic in your business"
      />

      <div className="grid gap-4 sm:grid-cols-3">
        <div className="card p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Total expenses</p>
          <p className="mt-1 text-xl font-bold text-rose-600">{formatINR(expenseTotal)}</p>
        </div>
        <div className="card p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Expense entries</p>
          <p className="mt-1 text-xl font-bold text-ink">{expenses.length}</p>
        </div>
        <div className="card p-5">
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Legacy income (read-only)</p>
          <p className="mt-1 text-xl font-bold text-brand-800">{formatINR(incomeTotal)}</p>
        </div>
      </div>

      <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          {expenses.length === 0 ? (
            <EmptyState
              icon={TrendingDown}
              title="No expenses yet"
              description="Expense entries recorded here or by your teams will appear here."
            />
          ) : (
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Expenses</h2>
                <a
                  href={`/api/doctor/income-expense/export?type=expense&period=${safePeriod}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-brand-300 hover:text-brand-800"
                >
                  Export
                </a>
              </div>
              <div className="table-shell">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Amount</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {expenses.map((t) => (
                      <tr key={t.id}>
                        <td className="text-slate-500">{formatDate(t.date)}</td>
                        <td className="text-ink">{t.description ?? "—"}</td>
                        <td className="text-slate-500">{t.expenseType ?? "—"}</td>
                        <td className="font-semibold text-rose-600">−{formatINR(Number(t.amount))}</td>
                        <td className="text-right">
                          <TransactionRowActions
                            tx={t}
                            incomeTypes={[]}
                            expenseTypes={expenseTypes}
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Legacy income entries stay readable — no form, no actions
              (billing audit §7.2: existing data is not lost). */}
          {legacyIncome.length > 0 && (
            <div>
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="flex items-center gap-2 text-[17px] font-semibold tracking-[-0.01em] text-ink">
                  <ReceiptText className="h-4 w-4 text-slate-400" /> Income (legacy)
                </h2>
                <a
                  href={`/api/doctor/income-expense/export?type=income&period=${safePeriod}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-brand-300 hover:text-brand-800"
                >
                  Export
                </a>
              </div>
              <div className="table-shell">
                <table className="data-table">
                  <thead>
                    <tr>
                      <th>Date</th>
                      <th>Description</th>
                      <th>Category</th>
                      <th>Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {legacyIncome.map((t) => (
                      <tr key={t.id}>
                        <td className="text-slate-500">{formatDate(t.date)}</td>
                        <td className="text-ink">{t.description ?? "—"}</td>
                        <td className="text-slate-500">{t.incomeType ?? "—"}</td>
                        <td className="font-semibold text-brand-800">+{formatINR(Number(t.amount))}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-xs text-slate-400">
                Income tracking has moved out of this module — these historical entries remain
                available here and in the export.
              </p>
            </div>
          )}
        </div>

        <div className="min-w-0 space-y-6">
          <TransactionForm expenseTypes={expenseTypes} />
          <CategoryManager expenseTypes={expenseTypes} />
        </div>
      </div>
    </div>
  );
}
