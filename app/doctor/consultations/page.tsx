import type { Metadata } from "next";
import Link from "next/link";
import { FileDown, Stethoscope } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { getConsultations, getUpcomingConsultationAppointments, resolvePracticeDoctorId } from "@/lib/queries/doctor";
import { listDoctorIdsFor } from "@/lib/queries/clinic";
import { PageHeader, EmptyState, StatusBadge } from "@/components/ui/dashboard-ui";
import { ConsultationList } from "@/components/mobile-view/consultations-list";
import { CalendarClock, ClipboardList } from "lucide-react";
import { formatDate } from "@/lib/utils";

export const metadata: Metadata = { title: "Consultations · Doctor" };

export default async function ConsultationsPage({
  searchParams,
}: {
  searchParams: Promise<{ page?: string }>;
}) {
  const user = await requireRole(["doctor", "receptionist"]);
  const searchParamsValue = await searchParams;
  const doctorId = resolvePracticeDoctorId(user);
  // Receptionists (and clinic-owner doctors) see the whole practice's history;
  // a member doctor sees strictly their own consultations.
  const doctorIds = await listDoctorIdsFor(user, doctorId);
  const page = Math.max(1, Number.parseInt(searchParamsValue.page ?? "1", 10) || 1);
  const { rows: consultations, hasMore } = await getConsultations(doctorIds, { page });
  // Booked-but-not-yet-recorded visits (panel audit §6.3) — so the page shows
  // appointments too, not only recorded consultations.
  const upcoming = await getUpcomingConsultationAppointments(doctorIds);
  const consultBase = user.role === "receptionist" ? "/receptionist/consultations" : "/doctor/consultations";
  const pageParams = (p: number) => (p > 1 ? `/doctor/consultations?page=${p}` : "/doctor/consultations");

  return (
    <div>
      <PageHeader
        title="Consultations"
        subtitle="History of all patient consultations and prescriptions"
      />

      {/* Upcoming booked appointments without a consultation record yet —
          the link opens the consultation flow for the visit. */}
      {upcoming.length > 0 && (
        <div className="mb-6">
          <h2 className="mb-2 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-wide text-slate-400">
            <CalendarClock className="h-4 w-4" /> Upcoming appointments
          </h2>
          <div className="grid gap-2 sm:grid-cols-2">
            {upcoming.map((a) => (
              <Link
                key={a.id}
                href={`${consultBase}/${a.id}`}
                className="flex items-center justify-between gap-3 rounded-xl border border-brand-100 bg-brand-50/50 px-4 py-3 transition-colors hover:border-brand-300"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-ink">
                    {a.patientName ?? a.patientString ?? "Walk-in patient"}
                    {a.patientRegistrationId ? ` · ${a.patientRegistrationId}` : ""}
                  </p>
                  <p className="text-xs text-slate-500">
                    {formatDate(a.date)} · {a.time}
                  </p>
                </div>
                <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-brand-700 px-3 py-1.5 text-[11px] font-semibold text-white">
                  <ClipboardList className="h-3.5 w-3.5" /> Start
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}

      {consultations.length === 0 ? (
        <EmptyState
          icon={Stethoscope}
          title="No consultations yet"
          description="Completed consultations will appear here with their prescription PDFs."
        />
      ) : (
        <>
          {/* Mobile: card list */}
          <ConsultationList consultations={consultations} shell="doctor" />
          {/* Desktop: table */}
          <div className="hidden sm:block">
            <div className="table-shell">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Date</th>
                    <th>Diagnosis</th>
                    <th>Follow-up</th>
                    <th className="text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {consultations.map((c) => (
                    <tr key={c.id}>
                      <td>
                        <p className="font-medium text-ink">{c.patientName}</p>
                        <p className="text-xs text-slate-400">
                          {c.patientPhone ?? c.patientRegistrationId ?? `#${c.patientId}`}
                        </p>
                      </td>
                      <td>{formatDate(c.consultationDate)}</td>
                      <td className="max-w-[220px] truncate text-slate-500">
                        {c.diagnosisNote ?? "—"}
                      </td>
                      <td>
                        {c.followUpDate ? (
                          <div>
                            <span className="text-xs text-slate-500">{c.followUpDate}</span>
                            <StatusBadge status={c.followUpStatus} />
                          </div>
                        ) : (
                          <span className="text-xs text-slate-300">—</span>
                        )}
                      </td>
                      <td className="text-right">
                        <div className="flex items-center justify-end gap-2">
                          <a
                            href={`/api/prescriptions/${c.id}`}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-brand-300 hover:text-brand-800"
                          >
                            <FileDown className="h-3.5 w-3.5" />
                            PDF
                          </a>
                          {c.appointmentId && (
                            <Link
                              href={`/doctor/consultations/${c.appointmentId}`}
                              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-brand-300 hover:text-brand-800"
                            >
                              View
                            </Link>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}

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