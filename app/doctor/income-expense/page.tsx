import type { Metadata } from "next";
import Link from "next/link";
import { Download, TrendingDown, ReceiptText } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { getTransactions, resolvePracticeDoctorId } from "@/lib/queries/doctor";
import { listDoctorIdsFor } from "@/lib/queries/clinic";
import { PageHeader, EmptyState } from "@/components/ui/dashboard-ui";
import { TransactionList } from "@/components/mobile-view/transactions-list";
import { TransactionForm } from "./transaction-form";
import { TransactionRowActions } from "./transaction-row-actions";
import { CategoryManager } from "./category-manager";
import { formatINR, formatDate } from "@/lib/utils";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Expenses · Doctor" };
export const dynamic = "force-dynamic";

const PERIODS = [
  { key: "all", label: "All time" },
  { key: "month", label: "This month" },
  { key: "last_month", label: "Last month" },
] as const;

type Period = (typeof PERIODS)[number]["key"];

/**
 * Expenses (billing audit §7.2) — the former Income & Expense ledger is now
 * expenses-only: the form and the main list track clinic expenses, and legacy
 * income entries remain readable (and exportable) in a dedicated read-only
 * section so no historical data is lost.
 */
export default async function IncomeExpensePage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; page?: string }>;
}) {
  const user = await requireRole(["doctor", "receptionist"]);
  const doctorId = resolvePracticeDoctorId(user);
  const { period: periodRaw } = await searchParams;
  const period: Period = periodRaw === "month" || periodRaw === "last_month" ? periodRaw : "all";
  // The ledger is keyed by the practice owner's userId — owners and their
  // staff fan out across all practice doctor ids (F-03); a member doctor
  // sees strictly their own ledger entries.
  const ledgerIds = await listDoctorIdsFor(user, doctorId);
  const params = await searchParams;
  const page = Math.max(1, Number.parseInt(params.page ?? "1", 10) || 1);
  const {
    rows,
    hasMore,
    expenseTotal,
    incomeTotal,
    expenseCount,
    incomeCount,
    expenseTypes,
  } = await getTransactions(ledgerIds, period, { page });
  const pageParams = (p: number) =>
    `/doctor/income-expense?${new URLSearchParams({
      ...(period !== "all" ? { period } : {}),
      ...(p > 1 ? { page: String(p) } : {}),
    }).toString()}`;

  // Page-local splits for the per-section lists; totals come from SQL over
  // the whole filtered period (correct across pages).
  const expenses = rows.filter((r) => r.type === 2);
  const legacyIncome = rows.filter((r) => r.type === 1);

  return (
    <div>
      <PageHeader
        title="Expenses"
        subtitle="Track your clinic's expenses"
        action={
          <div className="flex items-center gap-1 rounded-xl border border-slate-200 bg-white p-1">
            {PERIODS.map((p) => (
              <Link
                key={p.key}
                href={p.key === "all" ? "/doctor/income-expense" : `/doctor/income-expense?period=${p.key}`}
                className={cn(
                  "rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors",
                  period === p.key ? "bg-brand-700 text-white" : "text-slate-500 hover:text-brand-800"
                )}
              >
                {p.label}
              </Link>
            ))}
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <div className="card card-hover p-5">
          <div className="flex items-center justify-between">
            <p className="text-xs text-slate-500">Total expenses</p>
            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-accent-100 text-brand-700">
              <TrendingDown className="h-[15px] w-[15px]" />
            </span>
          </div>
          <p className="mt-3 font-display text-[26px] font-bold leading-8 tracking-[-0.02em] tabular-nums text-ink">{formatINR(expenseTotal)}</p>
          <p className="mt-3">
            <span className="inline-flex rounded-full bg-brand-50 px-2.5 py-1 text-[10px] font-semibold text-brand-800">{expenseCount} entries</span>
          </p>
        </div>
        <div className="card card-hover p-5">
          <p className="text-xs text-slate-500">Entries this period</p>
          <p className="mt-3 font-display text-[26px] font-bold leading-8 tracking-[-0.02em] tabular-nums text-ink">{expenseCount}</p>
          <p className="mt-3">
            <span className="inline-flex rounded-full bg-brand-50 px-2.5 py-1 text-[10px] font-semibold text-brand-800">Expense entries</span>
          </p>
        </div>
        <div className="card card-hover p-5">
          <p className="text-xs text-slate-500">Legacy income (read-only)</p>
          <p className="mt-3 font-display text-[26px] font-bold leading-8 tracking-[-0.02em] tabular-nums text-ink">{formatINR(incomeTotal)}</p>
          <p className="mt-3">
            <span className="inline-flex rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-600">{incomeCount} archived entries</span>
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1fr_380px]">
        <div className="min-w-0 space-y-6">
          <TransactionTable
            title="Expenses"
            rows={expenses}
            period={period}
            expenseTypes={expenseTypes}
          />
          {/* Legacy income entries stay readable — the module no longer adds
              income, but nothing historical is lost (billing audit §7.2). */}
          <LegacyIncomeTable rows={legacyIncome} period={period} />
        </div>

        <div className="min-w-0 space-y-6">
          <TransactionForm expenseTypes={expenseTypes} />
          <CategoryManager expenseTypes={expenseTypes} />
        </div>
      </div>

      {(page > 1 || hasMore) && (
        <div className="mt-5 flex items-center justify-center gap-3">
          {page > 1 && (
            <Link
              href={pageParams(page - 1)}
              className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-[13px] font-medium text-slate-600 transition-colors hover:border-brand-300 hover:text-brand-800"
            >
              Previous
            </Link>
          )}
          {hasMore && (
            <Link
              href={pageParams(page + 1)}
              className="rounded-full border border-slate-200 bg-white px-4 py-1.5 text-[13px] font-medium text-slate-600 transition-colors hover:border-brand-300 hover:text-brand-800"
            >
              Next
            </Link>
          )}
        </div>
      )}
    </div>
  );
}

function TransactionTable({
  title,
  rows,
  period,
  expenseTypes,
}: {
  title: string;
  rows: Awaited<ReturnType<typeof getTransactions>>["rows"];
  period: Period;
  expenseTypes: { id: number; name: string }[];
}) {
  if (rows.length === 0) {
    return (
      <div>
        <h2 className="mb-3 text-[17px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
        <EmptyState
          icon={TrendingDown}
          title="Nothing here yet"
          description="Add your first expense using the form."
        />
      </div>
    );
  }
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="min-w-0 truncate text-[17px] font-semibold tracking-[-0.01em] text-ink">{title}</h2>
        <a
          href={`/api/doctor/income-expense/export?type=expense&period=${period}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-brand-300 hover:text-brand-800"
        >
          <Download className="h-3.5 w-3.5" />
          Export
        </a>
      </div>
      {/* Mobile: card list */}
      <TransactionList
        rows={rows}
        tone="expense"
        incomeTypes={[]}
        expenseTypes={expenseTypes}
      />
      {/* Desktop: table */}
      <div className="hidden sm:block">
        <div className="table-shell">
          <table className="data-table">
            <thead>
              <tr>
                <th>Description</th>
                <th>Category</th>
                <th>Date</th>
                <th className="text-right">Amount</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td className="font-medium text-ink">{r.description ?? "—"}</td>
                  <td className="text-slate-500">{r.incomeType ?? r.expenseType ?? "—"}</td>
                  <td>{formatDate(r.date)}</td>
                  <td className="text-right font-semibold text-rose-600">−{formatINR(r.amount)}</td>
                  <td>
                    <TransactionRowActions
                      tx={r}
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
    </div>
  );
}

/** Read-only view over legacy income entries — no form, no actions. */
function LegacyIncomeTable({
  rows,
  period,
}: {
  rows: Awaited<ReturnType<typeof getTransactions>>["rows"];
  period: Period;
}) {
  if (rows.length === 0) return null;
  return (
    <div>
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 truncate text-[17px] font-semibold tracking-[-0.01em] text-ink">
          <ReceiptText className="h-4 w-4 text-slate-400" /> Income (legacy)
        </h2>
        <a
          href={`/api/doctor/income-expense/export?type=income&period=${period}`}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-brand-300 hover:text-brand-800"
        >
          <Download className="h-3.5 w-3.5" />
          Export
        </a>
      </div>
      <div className="table-shell">
        <table className="data-table">
          <thead>
            <tr>
              <th>Description</th>
              <th>Category</th>
              <th>Date</th>
              <th className="text-right">Amount</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td className="font-medium text-ink">{r.description ?? "—"}</td>
                <td className="text-slate-500">{r.incomeType ?? "—"}</td>
                <td>{formatDate(r.date)}</td>
                <td className="text-right font-semibold text-brand-800">+{formatINR(r.amount)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-xs text-slate-400">
        Income tracking has moved out of this module — these historical entries remain available
        here and in the export.
      </p>
    </div>
  );
}
