import type { Metadata } from "next";
import Link from "next/link";
import {
  UserCog,
  Users,
  Building2,
  Newspaper,
  Headset,
  UserPlus,
  ArrowUpRight,
  ClipboardList,
  PanelsTopLeft,
  ShieldCheck,
  MailWarning,
  ShieldAlert,
} from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import {
  getSuperAdminStats,
  getDoctors,
  getDoctorGrowth,
  getPatientGrowth,
  getTopClinics,
  getRecentTickets,
} from "@/lib/queries/super-admin";
import { getMailSettings, countPermissionlessStaff } from "@/lib/queries/admin";
import { getDormantAccounts } from "@/lib/queries/analytics";
import { StatCard, PageHeader, StatusBadge } from "@/components/ui/dashboard-ui";
import { MiniBarChart } from "@/components/dashboard/mini-bar-chart";
import { formatDate, formatINR } from "@/lib/utils";

export const metadata: Metadata = { title: "Dashboard · Super Admin" };

export default async function SuperAdminDashboardPage() {
  await requireRole(["super_admin"]);
  const [stats, doctors, doctorGrowth, patientGrowth, topClinics, recentTickets, dormant, mail, permlessStaff] =
    await Promise.all([
      getSuperAdminStats(),
      getDoctors(),
      getDoctorGrowth(6),
      getPatientGrowth(6),
      getTopClinics(5),
      getRecentTickets(5),
      getDormantAccounts(90),
      getMailSettings(),
      countPermissionlessStaff(),
    ]);

  return (
    <div>
      <PageHeader
        title="Platform overview"
        subtitle={formatDate(new Date())}
      />

      {/* Reevaluation Phase 2: a fresh install ships with no SMTP row, which
          silently blocks signup OTP and password-reset mail. Surface it where
          the person who can fix it is looking. */}
      {!mail?.host && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
          <MailWarning className="h-4 w-4 shrink-0" />
          Email is not configured — signup verification codes and password-reset
          mail cannot be delivered.
          <Link
            href="/super-admin/email-setup"
            className="font-semibold text-amber-900 underline underline-offset-2 hover:text-amber-700"
          >
            Configure SMTP →
          </Link>
        </div>
      )}

      {/* Redirect-loop fix follow-up: a staff account with zero effective
          permissions can open no panel at all — the receptionist case that
          surfaced as ERR_TOO_MANY_REDIRECTS. Surface it where the person who
          can fix it is looking, right next to the SMTP banner. */}
      {permlessStaff > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-900">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          {permlessStaff} staff account{permlessStaff === 1 ? "" : "s"} hold no dashboard
          permissions and cannot open any panel.
          <Link
            href="/super-admin/users?role=receptionist"
            className="font-semibold text-red-900 underline underline-offset-2 hover:text-red-700"
          >
            Review staff access →
          </Link>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard icon={UserCog} tone="brand" label="Doctors" value={stats.doctors} hint="Registered practices" />
        <StatCard icon={Users} tone="accent" label="Patients" value={stats.patients} hint="Across all clinics" />
        <StatCard icon={Building2} tone="amber" label="Clinics" value={stats.clinics} hint="Managed locations" />
        <StatCard icon={Headset} tone="rose" label="Open tickets" value={stats.openTickets} hint="Support queue" />
      </div>

      {/* Platform Operations Hub */}
      <div className="mt-5">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Platform Hub</h2>
          <span className="text-xs text-slate-400">Core administrative tools</span>
        </div>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          {[
            { icon: UserPlus, label: "Register Doctor", hint: "Create practitioner", href: "/super-admin/users" },
            { icon: Building2, label: "Add Clinic", hint: "Register facility", href: "/super-admin/clinics" },
            { icon: ClipboardList, label: "Masters Data", hint: "Specialties & tests", href: "/super-admin/masters" },
            { icon: ShieldCheck, label: "Audit Logs", hint: "Security & access", href: "/super-admin/audit-logs" },
            { icon: Newspaper, label: "Blog & Content", hint: "Health articles", href: "/super-admin/blogs" },
            { icon: PanelsTopLeft, label: "Landing Page", hint: "Marketing CMS", href: "/super-admin/landing" },
          ].map((q) => (
            <Link
              key={q.href}
              href={q.href}
              className="group flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-4 transition-all hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-soft"
            >
              <div className="flex items-center justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-100 text-brand-800 transition group-hover:bg-accent-200">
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

      {/* Growth charts */}
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div className="card p-6">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Doctor registrations · 6 months</h2>
          <div className="mt-4">
            <MiniBarChart points={doctorGrowth} tone="brand" />
          </div>
        </div>
        <div className="card p-6">
          <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Patient registrations · 6 months</h2>
          <div className="mt-4">
            <MiniBarChart points={patientGrowth} tone="accent" />
          </div>
        </div>
      </div>

      {/* Access review (DPDP hygiene): dormant dashboard accounts */}
      <div className="mt-4 card overflow-hidden">
        <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
          <div>
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Access review · dormant accounts</h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Dashboard accounts with no login activity for 90+ days — review and deactivate.
            </p>
          </div>
          <Link href="/super-admin/users" className="text-xs font-semibold text-brand-800 hover:underline">
            Manage users
          </Link>
        </div>
        {dormant.length === 0 ? (
          <p className="px-6 py-6 text-center text-sm text-slate-400">
            Every dashboard account has been active in the last 90 days. ✅
          </p>
        ) : (
          <div className="flex flex-wrap gap-2 px-6 py-4">
            {dormant.map((a) => (
              <span
                key={a.userId}
                className="inline-flex items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1.5 text-xs"
              >
                <span className="font-semibold text-ink">{a.name}</span>
                <span className="text-slate-400">{a.role}</span>
                <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-800">
                  {a.lastSeenDays == null ? "never logged in" : `${a.lastSeenDays}d ago`}
                </span>
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Top clinics + recent tickets */}
      <div className="mt-6 grid gap-4 lg:grid-cols-2">
        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Top clinics by revenue</h2>
          </div>
          {topClinics.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-slate-400">No billing data yet.</p>
          ) : (
            <div className="divide-y divide-slate-50">
              {topClinics.map((c) => (
                <div key={c.clinicId} className="flex items-center justify-between px-6 py-3.5">
                  <div>
                    <p className="text-sm font-semibold text-ink">{c.clinicName}</p>
                    <p className="text-xs text-slate-400">{c.doctorName} · {c.count} bills</p>
                  </div>
                  <span className="text-sm font-bold text-brand-800">{formatINR(c.total)}</span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card overflow-hidden">
          <div className="flex items-center justify-between border-b border-slate-100 px-6 py-4">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Recent support tickets</h2>
            <Link href="/super-admin/support" className="text-xs font-semibold text-brand-800 hover:underline">
              View all
            </Link>
          </div>
          {recentTickets.length === 0 ? (
            <p className="px-6 py-8 text-center text-sm text-slate-400">No tickets yet.</p>
          ) : (
            <div className="divide-y divide-slate-50">
              {recentTickets.map((t) => (
                <div key={t.id} className="flex items-center justify-between gap-3 px-6 py-3.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-ink">#{t.id} · {t.subject}</p>
                    <p className="text-xs text-slate-400">{t.userName} · {formatDate(t.createdAt)}</p>
                  </div>
                  <StatusBadge status={t.status} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      <div className="mt-6">
        {/* Recent doctors */}
        <div className="min-w-0">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Recent doctor registrations</h2>
            <Link href="/super-admin/doctors" className="group inline-flex items-center gap-1 text-xs font-semibold text-brand-800 hover:text-brand-600">
              View all <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </div>
          <div className="table-shell">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Doctor</th>
                  <th>Qualification</th>
                  <th>Joined</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {doctors.length === 0 && (
                  <tr><td colSpan={4} className="py-8 text-center text-slate-400">No doctors registered yet.</td></tr>
                )}
                {doctors.slice(0, 8).map((d) => (
                  <tr key={d.id}>
                    <td>
                      <p className="font-semibold text-ink">{d.name}</p>
                      <p className="text-xs text-slate-400">{d.email}</p>
                    </td>
                    <td className="text-slate-500">{d.qualification ?? "—"}</td>
                    <td>{formatDate(d.createdAt)}</td>
                    <td><StatusBadge status={d.status ?? "active"} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </div>
  );
}
