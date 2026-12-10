import type { Metadata } from "next";
import Link from "next/link";
import { UserCog } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { getDoctors, getClinicsForDoctors } from "@/lib/queries/super-admin";
import { PageHeader, EmptyState, StatusBadge } from "@/components/ui/dashboard-ui";
import { initials, formatDate } from "@/lib/utils";
import { DoctorPermissionsDialog } from "./doctor-permissions";
import { DoctorStatusToggle } from "./doctor-status-toggle";

export const metadata: Metadata = { title: "Manage Doctors · Super Admin" };

export default async function DoctorsPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string }>;
}) {
  await requireRole(["super_admin"]);
  const { q } = await searchParams;
  const doctors = await getDoctors(q);
  // Sub-list (clinics audit): every card expands to the doctor's clinics.
  const clinicMap = await getClinicsForDoctors(doctors.map((d) => d.id));

  return (
    <div>
      <PageHeader
        title="Manage doctors"
        subtitle={`${doctors.length} registered doctor${doctors.length === 1 ? "" : "s"}`}
      />
      <form className="mb-5 flex max-w-md gap-2">
        <input name="q" defaultValue={q} placeholder="Search by name, email or phone…" aria-label="Search doctors by name, email or phone" className="input" />
        <button type="submit" className="btn-primary shrink-0">Search</button>
      </form>

      {doctors.length === 0 ? (
        <EmptyState icon={UserCog} title="No doctors found" description="Try a different search term." />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {doctors.map((d) => (
            <div key={d.id} className="card card-hover p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-brand-700 text-sm font-bold text-white">
                  {initials(d.name)}
                </span>
                <div className="min-w-0">
                  <Link href={`/super-admin/doctors/${d.id}`} className="truncate font-semibold text-ink hover:text-brand-800 hover:underline">
                    {d.name}
                  </Link>
                  <p className="truncate text-xs text-slate-400">{d.email}</p>
                </div>
                <div className="ml-auto"><StatusBadge status={d.status ?? "active"} /></div>
              </div>
              <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-500">
                <p>📞 {d.phone ?? "—"}</p>
                <p>🎓 {d.qualification ?? "—"}</p>
                <p>🪪 {d.registrationNumber ?? "—"}</p>
                <p>Joined {formatDate(d.createdAt)}</p>
              </div>
              <div className="mt-4 flex items-center justify-between border-t border-slate-100 pt-3">
                {(() => {
                  const links = clinicMap.get(d.id) ?? [];
                  return (
                    <details className="w-full group">
                      <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold text-slate-500 transition-colors hover:text-brand-800">
                        <span>
                          Clinics ({links.length})
                        </span>
                        <span className="text-[10px] text-slate-400 group-open:hidden">show ▾</span>
                        <span className="hidden text-[10px] text-slate-400 group-open:inline">hide ▴</span>
                      </summary>
                      <ul className="mt-2 space-y-1.5">
                        {links.length === 0 && <li className="text-xs text-slate-400">No clinics yet.</li>}
                        {links.map((l) => (
                          <li key={`${l.clinicId}:${l.relation}`} className="flex items-center justify-between gap-2 text-xs">
                            <Link
                              href={`/super-admin/clinics`}
                              className="truncate font-medium text-slate-600 hover:text-brand-800 hover:underline"
                            >
                              {l.clinicName}
                            </Link>
                            <span className="flex flex-shrink-0 items-center gap-1.5">
                              <span
                                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                                  l.relation === "owner" ? "bg-brand-50 text-brand-800" : "bg-slate-100 text-slate-500"
                                }`}
                              >
                                {l.relation === "owner" ? "Owner" : "Member"}
                              </span>
                              {l.isActive === false && (
                                <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] text-slate-400">inactive</span>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  );
                })()}
              </div>
              <div className="mt-3 flex items-center justify-between border-t border-slate-100 pt-3">
                <DoctorPermissionsDialog doctorId={d.id} doctorName={d.name} />
                <div className="flex items-center gap-2">
                  <DoctorStatusToggle doctorId={d.id} currentStatus={d.status ?? "active"} />
                  {d.trialEndsAt && (
                    <span className="text-[11px] font-medium text-slate-400">
                      Trial ends {formatDate(d.trialEndsAt)}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
