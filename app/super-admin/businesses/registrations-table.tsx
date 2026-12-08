"use client";

import { useTransition } from "react";
import { Check, X } from "lucide-react";
import { approveBusinessRegistration, rejectBusinessRegistration } from "./actions";
import { StatusBadge } from "@/components/ui/dashboard-ui";
import { formatDate } from "@/lib/utils";
import type { BusinessRegistrationRow } from "@/lib/queries/admin";

/**
 * Super-admin review queue for the public "Register My Business" form
 * (owner audit §4). Approving mints the business + owner via the standard
 * onboarding flow and emails the applicant their credentials.
 */
export function RegistrationQueue({ rows }: { rows: BusinessRegistrationRow[] }) {
  const [pending, startTransition] = useTransition();

  const run = (fn: () => Promise<{ error: string | null }>) =>
    startTransition(async () => {
      const res = await fn();
      if (res.error) window.alert(res.error);
    });

  if (rows.length === 0) return null;

  return (
    <div className="mb-8">
      <h2 className="font-display text-lg font-bold text-ink">Registration requests</h2>
      <p className="mt-1 text-xs text-slate-500">
        Self-serve submissions from the public &ldquo;Register My Business&rdquo; form. Approving
        creates the business, owner account and first clinic, and emails the applicant a temporary
        password.
      </p>

      <div className="table-shell mt-3">
        <table className="data-table">
          <thead>
            <tr>
              <th>Business / clinic</th>
              <th>Applicant</th>
              <th>Doctors</th>
              <th>Submitted</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <td>
                  <p className="font-medium text-ink">{r.businessName}</p>
                  <p className="text-xs text-slate-400">
                    {r.clinicName} · {r.clinicAddress} · {r.clinicPhone}
                  </p>
                  {r.message && (
                    <p className="mt-1 max-w-md truncate text-xs text-slate-400" title={r.message}>
                      &ldquo;{r.message}&rdquo;
                    </p>
                  )}
                </td>
                <td>
                  <p className="flex items-center gap-1.5 text-sm text-ink">
                    {r.ownerName}
                    {r.ownerIsDoctor && (
                      <span
                        className="inline-flex items-center rounded-full bg-brand-50 px-2 py-0.5 text-[10px] font-semibold text-brand-800"
                        title="This applicant is also a doctor — approval creates a bookable owner-doctor account"
                      >
                        Doctor-owner
                      </span>
                    )}
                  </p>
                  <p className="text-xs text-slate-400">{r.ownerEmail}</p>
                  {r.ownerIsDoctor && (r.ownerSpecialization || r.ownerQualification) && (
                    <p className="text-xs text-slate-400">
                      {[r.ownerSpecialization, r.ownerQualification].filter(Boolean).join(" · ")}
                    </p>
                  )}
                  <p className="text-xs text-slate-400">{r.ownerPhone ?? "—"}</p>
                </td>
                <td className="text-slate-500">{r.doctorsCount ?? "—"}</td>
                <td className="text-slate-500">{formatDate(r.createdAt)}</td>
                <td>
                  <StatusBadge status={r.status === "pending" ? "pending" : r.status} />
                </td>
                <td className="text-right">
                  {r.status === "pending" ? (
                    <div className="flex items-center justify-end gap-2">
                      <button
                        disabled={pending}
                        onClick={() => run(() => approveBusinessRegistration(r.id))}
                        className="inline-flex items-center gap-1.5 rounded-full bg-brand-700 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-600 disabled:opacity-60"
                      >
                        <Check className="h-3.5 w-3.5" /> Approve
                      </button>
                      <button
                        disabled={pending}
                        onClick={() => run(() => rejectBusinessRegistration(r.id))}
                        className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 px-3.5 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-rose-200 hover:text-rose-600 disabled:opacity-60"
                      >
                        <X className="h-3.5 w-3.5" /> Reject
                      </button>
                    </div>
                  ) : (
                    <span className="text-xs text-slate-400">Reviewed</span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
