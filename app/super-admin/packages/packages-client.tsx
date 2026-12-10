"use client";

import { useActionState, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Pencil, Plus, X } from "lucide-react";
import { createPackage, togglePackage, updatePackage, type PackageActionResult } from "./actions";
import { StatusBadge } from "@/components/ui/dashboard-ui";
import { formatDate } from "@/lib/utils";

const initialState: PackageActionResult = { error: null };

export type PackageRow = {
  id: string;
  name: string;
  description: string | null;
  monthlyAmount: number; // paise
  yearlyAmount: number; // paise
  staffSeats: number;
  roleManagement: boolean;
  multiVendorLabTests: boolean;
  isActive: boolean;
  badge: string | null;
  sortOrder: number;
  createdAt: string | null;
};

function rupees(paise: number): string {
  return `₹${(paise / 100).toLocaleString("en-IN")}`;
}

/**
 * Create / edit a purchasable plan. Feature selection is the point: the two
 * module-backed gates (Role management, Multi-vendor lab tests) plus the
 * staff-seat count are exactly what lib/packages/entitlements enforces —
 * everything else in the app is common to every plan.
 */
function PackageForm({
  pkg,
  onDone,
}: {
  pkg?: PackageRow | null;
  onDone: () => void;
}) {
  const [state, formAction, pending] = useActionState(pkg ? updatePackage : createPackage, initialState);
  const router = useRouter();

  useEffect(() => {
    if (state !== initialState && state.error === null) {
      router.refresh();
      onDone();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state]);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4" onClick={onDone}>
      <div
        className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between">
          <div>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
              {pkg ? `Edit package: ${pkg.name}` : "Create package"}
            </h2>
            <p className="mt-1 text-sm text-slate-500">
              Saved plans appear on the live pricing page and gate exactly the features you tick.
            </p>
          </div>
          <button type="button" onClick={onDone} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <form action={formAction} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
          {pkg && <input type="hidden" name="id" value={pkg.id} />}
          <div className="sm:col-span-2">
            <label htmlFor="pkg_name" className="label">Package name</label>
            <input id="pkg_name" name="name" required maxLength={255} defaultValue={pkg?.name ?? ""} className="input" placeholder="e.g. Growth Plan" />
            {pkg && <p className="mt-1 text-xs text-slate-400">Checkout id <code>{pkg.id}</code> is immutable.</p>}
          </div>
          <div>
            <label htmlFor="pkg_monthly" className="label">Monthly price (₹)</label>
            <input id="pkg_monthly" name="monthly_price" type="number" min="1" step="1" required defaultValue={pkg ? pkg.monthlyAmount / 100 : ""} className="input" placeholder="799" />
          </div>
          <div>
            <label htmlFor="pkg_yearly" className="label">Yearly price (₹)</label>
            <input id="pkg_yearly" name="yearly_price" type="number" min="1" step="1" required defaultValue={pkg ? pkg.yearlyAmount / 100 : ""} className="input" placeholder="7990" />
          </div>
          <div>
            <label htmlFor="pkg_seats" className="label">Staff seats</label>
            <input id="pkg_seats" name="staff_seats" type="number" min="0" max="999" step="1" required defaultValue={pkg?.staffSeats ?? 1} className="input" />
            <p className="mt-1 text-xs text-slate-400">Receptionists/manager accounts the plan may hold.</p>
          </div>
          <div>
            <label htmlFor="pkg_badge" className="label">Badge (optional)</label>
            <input id="pkg_badge" name="badge" maxLength={100} defaultValue={pkg?.badge ?? ""} className="input" placeholder="✦ Most Popular" />
          </div>
          <div>
            <label htmlFor="pkg_sort" className="label">Display order</label>
            <input id="pkg_sort" name="sort_order" type="number" step="1" defaultValue={pkg?.sortOrder ?? 0} className="input" />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="pkg_desc" className="label">Description (optional)</label>
            <textarea id="pkg_desc" name="description" rows={2} maxLength={1000} defaultValue={pkg?.description ?? ""} className="input resize-none" placeholder="One line shown under the plan name…" />
          </div>

          <fieldset className="sm:col-span-2 rounded-xl border border-slate-200 p-4">
            <legend className="px-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Features</legend>
            <label className="flex items-center gap-2 py-1.5 text-sm text-slate-700">
              <input type="checkbox" name="role_management" defaultChecked={pkg?.roleManagement ?? false} className="h-4 w-4 rounded border-slate-300" />
              Role management <span className="text-xs text-slate-400">(custom roles + staff permissions)</span>
            </label>
            <label className="flex items-center gap-2 py-1.5 text-sm text-slate-700">
              <input type="checkbox" name="multi_vendor_lab_tests" defaultChecked={pkg?.multiVendorLabTests ?? false} className="h-4 w-4 rounded border-slate-300" />
              Multi-vendor lab tests <span className="text-xs text-slate-400">(lab-vendor management)</span>
            </label>
          </fieldset>

          {state.error && (
            <p className="sm:col-span-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {state.error}
            </p>
          )}
          <div className="sm:col-span-2">
            <button type="submit" disabled={pending} className="btn-primary w-full disabled:opacity-50">
              {pending ? "Saving…" : pkg ? "Save changes" : "Create package"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

export function PackagesTable({ rows }: { rows: PackageRow[] }) {
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<PackageRow | null>(null);
  const [toggling, setToggling] = useState<string | null>(null);
  const router = useRouter();

  async function handleToggle(pkg: PackageRow) {
    setToggling(pkg.id);
    const res = await togglePackage(pkg.id);
    setToggling(null);
    if (!res.error) router.refresh();
  }

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <p className="text-sm text-slate-500">{rows.length} plan{rows.length === 1 ? "" : "s"} in the catalog</p>
        <button type="button" onClick={() => setCreating(true)} className="btn-primary inline-flex items-center gap-2">
          <Plus className="h-4 w-4" /> Create package
        </button>
      </div>

      <div className="space-y-3">
        {rows.map((p) => (
          <div key={p.id} className="card flex flex-wrap items-center gap-4 p-4">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold text-ink">{p.name}</p>
                <code className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-500">{p.id}</code>
                <StatusBadge status={p.isActive ? "active" : "inactive"} />
                {p.badge && <span className="badge bg-brand-50 text-brand-800">{p.badge}</span>}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                <span className="font-semibold text-slate-700">{rupees(p.monthlyAmount)} / mo · {rupees(p.yearlyAmount)} / yr</span>
                <span>{p.staffSeats} staff seat{p.staffSeats === 1 ? "" : "s"}</span>
                <span className={p.roleManagement ? "font-medium text-emerald-700" : "text-slate-400"}>
                  {p.roleManagement ? <Check className="mr-0.5 inline h-3 w-3" /> : null}Role management
                </span>
                <span className={p.multiVendorLabTests ? "font-medium text-emerald-700" : "text-slate-400"}>
                  {p.multiVendorLabTests ? <Check className="mr-0.5 inline h-3 w-3" /> : null}Multi-vendor lab tests
                </span>
                {p.createdAt && <span>added {formatDate(p.createdAt)}</span>}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditing(p)}
                className="rounded-lg border border-slate-200 p-2 text-slate-500 transition-colors hover:border-brand-300 hover:text-brand-800"
                aria-label={`Edit ${p.name}`}
              >
                <Pencil className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => handleToggle(p)}
                disabled={toggling === p.id}
                className={`rounded-lg px-3 py-2 text-xs font-semibold transition-colors disabled:opacity-50 ${
                  p.isActive
                    ? "border border-red-200 text-red-600 hover:bg-red-50"
                    : "border border-emerald-200 text-emerald-700 hover:bg-emerald-50"
                }`}
              >
                {toggling === p.id ? "…" : p.isActive ? "Deactivate" : "Activate"}
              </button>
            </div>
          </div>
        ))}
      </div>

      {creating && <PackageForm onDone={() => setCreating(false)} />}
      {editing && <PackageForm pkg={editing} onDone={() => setEditing(null)} />}
    </div>
  );
}
