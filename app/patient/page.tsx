import type { Metadata } from "next";
import Link from "next/link";
import {
  CalendarDays,
  CalendarCheck2,
  FileHeart,
  Wallet,
  Stethoscope,
  ArrowUpRight,
  FlaskConical,
  ReceiptText,
  FileText,
  FolderHeart,
} from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { getPatientStats, getUpcomingPatientAppointments, getPatientConsultations } from "@/lib/queries/patient";
import { StatCard, PageHeader, StatusBadge, EmptyState } from "@/components/ui/dashboard-ui";
import { formatDate, formatINR } from "@/lib/utils";

export const metadata: Metadata = { title: "Dashboard · Patient" };
export const dynamic = "force-dynamic";

export default async function PatientDashboardPage() {
  const user = await requireRole(["patient"]);
  const [stats, upcomingAppointments, consultations] = await Promise.all([
    getPatientStats(user.id),
    getUpcomingPatientAppointments(user.id),
    getPatientConsultations(user.id),
  ]);

  const careServices = [
    {
      icon: Stethoscope,
      label: "Find a Doctor",
      hint: "Specialists and clinics",
      href: "/patient/find-doctor",
      tone: "brand",
    },
    {
      icon: CalendarDays,
      label: "Book Visit",
      hint: "In-clinic and video OPD",
      href: "/patient/appointments/book",
      tone: "accent",
    },
    {
      icon: FileText,
      label: "Prescriptions",
      hint: "Digital Rx and dosages",
      href: "/patient/prescriptions",
      tone: "amber",
    },
    {
      icon: FlaskConical,
      label: "Test Reports",
      hint: "Pathology and labs",
      href: "/patient/test-reports",
      tone: "teal",
    },
    {
      icon: FolderHeart,
      label: "Health Records",
      hint: "Medical history and vitals",
      href: "/patient/records",
      tone: "violet",
    },
    {
      icon: ReceiptText,
      label: "My Bills",
      hint: "Invoices and payment slips",
      href: "/patient/bills",
      tone: "rose",
    },
  ];

  return (
    <div>
      <PageHeader
        title="Dashboard"
        subtitle={`${upcomingAppointments.length} upcoming appointment${upcomingAppointments.length === 1 ? "" : "s"} · ${consultations.length} consultation${consultations.length === 1 ? "" : "s"}`}
      />

      {/* KPI Stats Strip */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={CalendarDays} tone="brand" label="Upcoming visits" value={stats.upcoming} hint="Scheduled with your doctor" />
        <StatCard icon={CalendarCheck2} tone="accent" label="Completed visits" value={stats.completed} hint="Of all appointments" />
        <StatCard icon={FileHeart} tone="amber" label="Consultations" value={stats.consultations} hint="Records on file" />
        <StatCard icon={Wallet} tone="rose" label="Total billed" value={formatINR(stats.billed)} hint="All time" />
      </div>

      {/* Care Services Navigation Strip */}
      <div className="mt-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Care Services</h2>
          <span className="text-xs text-slate-400">Quick patient actions</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {careServices.map((q) => (
            <Link
              key={q.href}
              href={q.href}
              className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 transition-all hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-soft"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-100 text-brand-800 transition group-hover:bg-brand-800 group-hover:text-white">
                  <q.icon className="h-5 w-5" />
                </span>
                <ArrowUpRight className="h-4 w-4 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-700" />
              </div>
              <div className="mt-3">
                <p className="text-sm font-semibold text-ink">{q.label}</p>
                <p className="mt-0.5 truncate text-[11px] text-slate-400">{q.hint}</p>
              </div>
            </Link>
          ))}
        </div>
      </div>

      {/* Main Schedule & Health Records Section */}
      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        {/* Upcoming appointments */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Your appointments</h2>
            <Link href="/patient/appointments" className="group inline-flex items-center gap-1 text-xs font-semibold text-brand-800 hover:text-brand-600">
              View all <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {upcomingAppointments.length === 0 ? (
            <EmptyState
              icon={CalendarDays}
              title="No upcoming appointments"
              description="Book a visit with your doctor, or contact the front desk to schedule one."
              action={{ href: "/patient/appointments/book", label: "Book Appointment" }}
            />
          ) : (
            <div className="space-y-3">
              {upcomingAppointments.slice(0, 5).map((a) => (
                <div key={a.id} className="card card-hover p-4">
                  <div className="flex items-center gap-4">
                    <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-navy-950 text-accent-400">
                      <Stethoscope className="h-5 w-5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-ink">
                        {a.doctorName}
                        {a.doctorQualification ? <span className="ml-1 text-xs font-normal text-slate-400">{a.doctorQualification}</span> : null}
                      </p>
                      <p className="text-xs capitalize text-slate-400">
                        {formatDate(a.date)} at {a.time} · {a.caseType.replace(/_/g, " ")}
                      </p>
                    </div>
                    <StatusBadge status={a.status} />
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent consultations */}
        <div>
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Recent consultations</h2>
            <Link href="/patient/prescriptions" className="group inline-flex items-center gap-1 text-xs font-semibold text-brand-800 hover:text-brand-600">
              View all <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          {consultations.length === 0 ? (
            <EmptyState
              icon={FileHeart}
              title="No consultations recorded"
              description="After your first consultation, your diagnosis and medications will appear here."
            />
          ) : (
            <div className="space-y-3">
              {consultations.slice(0, 4).map((c) => (
                <div key={c.id} className="card p-4">
                  <div className="flex items-center justify-between">
                    <p className="text-sm font-semibold text-ink">{formatDate(c.consultationDate)}</p>
                    <span className="badge bg-brand-100 text-brand-800">{c.doctorName}</span>
                  </div>
                  <p className="mt-2 text-sm text-slate-500">{c.diagnosisNote ?? c.symptomsNote ?? "Consultation notes"}</p>
                  {c.followUpDate && (
                    <p className="mt-2 text-xs font-medium text-accent-700">Next follow-up: {c.followUpDate}</p>
                  )}
                  {c.medications.length > 0 && (
                    <div className="mt-3 flex flex-wrap gap-1.5">
                      {c.medications.slice(0, 4).map((m) => (
                        <span key={m.id} className="badge bg-slate-100 text-slate-600">{m.medicineName}</span>
                      ))}
                      {c.medications.length > 4 && (
                        <span className="badge bg-slate-100 text-slate-400">+{c.medications.length - 4} more</span>
                      )}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
