import Link from "next/link";
import {
  CalendarDays,
  CalendarPlus,
  CheckCircle2,
  ClipboardList,
  Stethoscope,
  Users,
  ArrowUpRight,
  FileText,
  FlaskConical,
  Video,
  Clock,
  UserPlus,
  CreditCard,
} from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { canBookAppointments, getUserPermissions } from "@/lib/auth/user";
import {
  getTodaysAppointments,
  getRecentAppointments,
  resolvePracticeDoctorId,
  isPracticeWideUser,
} from "@/lib/queries/doctor";
import { getPracticeDoctorIds } from "@/lib/queries/clinic";
import { getDashboardStats } from "@/lib/queries/analytics";
import { StatCard, StatusBadge, EmptyState } from "@/components/ui/dashboard-ui";
import { timeGreeting, formatDate, firstName } from "@/lib/utils";

/**
 * Doctor dashboard: personal greeting, a self-scoped KPI strip (own numbers
 * only, per the D4 privacy rule; receptionists see their practice counts),
 * today's clinical queue with direct consultation triggers, clinical worklist hub,
 * and recent booking history.
 */
export default async function DoctorDashboardPage() {
  const user = await requireRole(["doctor", "receptionist"]);
  const doctorId = resolvePracticeDoctorId(user);
  // Quick-action UI follows the same gates as the pages they link to
  // (roles/permissions audit §2.4 — no button a role cannot use).
  const [canBook, perms] = await Promise.all([
    canBookAppointments(user),
    getUserPermissions(user.id),
  ]);
  // Receptionists see the whole practice queue; doctors see their own.
  const isReceptionist = isPracticeWideUser(user.role);
  const practiceIds = isReceptionist ? await getPracticeDoctorIds(doctorId) : [];
  const statsScope = isReceptionist ? practiceIds : [user.id];

  const [todays, recent, stats] = await Promise.all([
    getTodaysAppointments(statsScope),
    getRecentAppointments(statsScope, 6),
    getDashboardStats(statsScope),
  ]);

  const kpis = [
    {
      icon: CalendarDays,
      tone: "brand" as const,
      label: isReceptionist ? "Appointments today" : "My appointments today",
      value: stats.todayCount,
      hint: isReceptionist ? "Across the practice" : "Your OPD schedule",
    },
    {
      icon: CheckCircle2,
      tone: "accent" as const,
      label: "Completed this week",
      value: stats.completedWeek,
      hint: "Last 7 days",
    },
    {
      icon: ClipboardList,
      tone: "amber" as const,
      label: "Follow-ups due",
      value: stats.followUpsDue,
      hint: "Pending patient callbacks",
    },
    {
      icon: Users,
      tone: "rose" as const,
      label: isReceptionist ? "Practice patients" : "My patients",
      value: stats.totalPatients,
      hint: "Registered in records",
    },
  ];

  const quickTools = [
    {
      icon: FileText,
      label: "Prescription Refills",
      hint: "Pending patient refill requests",
      href: "/doctor/refills",
    },
    {
      icon: Video,
      label: "Tele-Consultations",
      hint: "Online video consultations",
      href: "/doctor/online-consultations",
    },
    {
      icon: FlaskConical,
      label: "Lab Test Orders",
      hint: "Pathology and diagnostic reports",
      href: "/doctor/test-bookings",
    },
    {
      icon: Users,
      label: "Patient Directory",
      hint: "Clinical profiles and vitals history",
      href: "/doctor/patients",
    },
    {
      icon: Clock,
      label: "My OPD Schedule",
      hint: "Weekly slot roster and timings",
      href: "/doctor/schedule",
    },
    {
      icon: CreditCard,
      label: "Billing & Ledger",
      hint: "Invoices and fee payments",
      href: "/doctor/billing",
    },
  ];

  return (
    <div>
      {/* Header and Quick Actions */}
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-[22px] font-bold tracking-[-0.02em] text-ink sm:text-[26px]">
            {timeGreeting()}, {firstName(user.name)}
          </h1>
          <p className="mt-1 text-[13px] text-slate-500">
            {isReceptionist
              ? "Practice front-desk schedule and clinical operations."
              : "Here is your active OPD schedule and clinical triage."}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          {canBook ? (
            <>
              <Link
                href="/doctor/patients/new"
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink transition hover:border-brand-300 hover:bg-slate-50"
              >
                <UserPlus className="h-3.5 w-3.5 text-slate-500" />
                New Patient
              </Link>
              <Link href="/doctor/appointments/book" className="btn-primary">
                <CalendarPlus className="h-4 w-4" />
                Book Appointment
              </Link>
            </>
          ) : (
            <>
              {perms.has("schedule") && (
                <Link
                  href="/doctor/schedule"
                  className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-ink transition hover:border-brand-300 hover:bg-slate-50"
                >
                  <Clock className="h-3.5 w-3.5 text-slate-500" />
                  Schedule
                </Link>
              )}
              {perms.has("registrations") && (
                <Link
                  href="/doctor/patients"
                  className="inline-flex items-center gap-2 rounded-full bg-brand-800 px-4 py-2 text-xs font-semibold text-white shadow-sm transition hover:bg-brand-700 active:scale-[0.98]"
                >
                  <Users className="h-3.5 w-3.5" />
                  Find Patient
                </Link>
              )}
            </>
          )}
        </div>
      </div>

      {/* KPI metric strip */}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {kpis.map((k) => (
          <StatCard key={k.label} icon={k.icon} tone={k.tone} label={k.label} value={k.value} hint={k.hint} />
        ))}
      </div>

      {/* Mid Bento: Clinical Queue + Quick Tools Hub */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[1fr_340px] [&>*]:min-w-0">
        {/* Today's Clinical Queue */}
        <div className="card flex flex-col p-6">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
                Today&apos;s Clinical Queue
              </h2>
              <p className="text-xs text-slate-400">
                {todays.length} patient{todays.length === 1 ? "" : "s"} scheduled for today
              </p>
            </div>
            <Link
              href="/doctor/appointments"
              className="inline-flex items-center gap-1 rounded-full bg-accent-100 px-3 py-1.5 text-[11px] font-semibold text-brand-800 transition hover:bg-accent-200"
            >
              View all
            </Link>
          </div>
          <div className="mt-4 flex-1">
            {todays.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-slate-200 bg-surface-subtle px-6 py-12 text-center">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
                  <CalendarDays className="h-6 w-6" />
                </span>
                <p className="mt-3 text-sm font-semibold text-ink">No appointments today</p>
                <p className="mt-1 text-xs text-slate-400">
                  Your schedule is clear. Bookings made by the front desk will appear here.
                </p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {todays.map((a) => (
                  <div key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3.5 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                        <Stethoscope className="h-4 w-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-ink">
                          {a.patientName}
                        </p>
                        <p className="mt-0.5 text-xs text-slate-400">
                          {a.time} · <span className="capitalize">{a.caseType.replace(/_/g, " ")}</span>
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2.5">
                      <StatusBadge status={a.status} />
                      <Link
                        href={`/doctor/consultations/${a.id}`}
                        className="inline-flex items-center gap-1 rounded-full bg-brand-800 px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-brand-700 active:scale-[0.98]"
                      >
                        {a.status === "completed" ? "Review" : "Consult"}
                        <ArrowUpRight className="h-3 w-3" />
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Clinical Operations Hub */}
        <div className="card flex flex-col p-6">
          <div className="mb-4">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">
              Clinical Workspace
            </h2>
            <p className="text-xs text-slate-400">Quick tools and patient records</p>
          </div>
          <div className="grid gap-2.5 flex-1">
            {quickTools.map((t) => (
              <Link
                key={t.href}
                href={t.href}
                className="group flex items-center gap-3 rounded-2xl border border-slate-100 bg-surface-subtle p-3.5 transition-all hover:-translate-y-0.5 hover:border-brand-200 hover:bg-white hover:shadow-soft"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-accent-100 text-brand-800 transition group-hover:bg-brand-800 group-hover:text-white">
                  <t.icon className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-semibold text-ink">{t.label}</p>
                  <p className="truncate text-[11px] text-slate-400">{t.hint}</p>
                </div>
                <ArrowUpRight className="h-3.5 w-3.5 text-slate-300 transition group-hover:translate-x-0.5 group-hover:text-brand-700" />
              </Link>
            ))}
          </div>
        </div>
      </div>

      {/* Recent appointments table */}
      <div className="mt-6">
        {recent.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title="No appointments yet"
            description={
              canBook
                ? "Book your first appointment to see it here."
                : "Appointments booked by reception will appear here."
            }
            action={
              canBook
                ? { href: "/doctor/appointments/book", label: "Book appointment" }
                : undefined
            }
          />
        ) : (
          <div className="card overflow-hidden">
            <div className="flex items-center justify-between px-6 py-4">
              <div>
                <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Recent Appointments</h2>
                <p className="text-xs text-slate-400">Latest completed and scheduled bookings</p>
              </div>
              <Link href="/doctor/appointments" className="inline-flex items-center gap-1 text-xs font-semibold text-brand-800 hover:text-brand-600">
                View all <ArrowUpRight className="h-3.5 w-3.5" />
              </Link>
            </div>
            <div className="border-t border-slate-100">
              <table className="data-table">
                <thead>
                  <tr>
                    <th>Patient</th>
                    <th>Date</th>
                    <th>Time</th>
                    <th>Visit type</th>
                    <th>Status</th>
                    <th className="text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((a) => (
                    <tr key={a.id}>
                      <td className="font-semibold text-ink">{a.patientName}</td>
                      <td>{formatDate(a.date)}</td>
                      <td>{a.time}</td>
                      <td className="capitalize">{a.caseType.replace(/_/g, " ")}</td>
                      <td><StatusBadge status={a.status} /></td>
                      <td className="text-right">
                        <Link
                          href={`/doctor/consultations/${a.id}`}
                          className="inline-flex items-center gap-1 text-xs font-semibold text-brand-800 hover:underline"
                        >
                          View <ArrowUpRight className="h-3 w-3" />
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
