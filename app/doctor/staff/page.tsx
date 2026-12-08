import type { Metadata } from "next";
import { ShieldAlert, Users } from "lucide-react";
import { requireRole } from "@/lib/auth/guard";
import { resolvePracticeDoctorId } from "@/lib/queries/doctor";
import { listPracticeReceptionists, listPracticeRoleOptions, listRoleAssignments, filterPermissionlessStaff } from "@/lib/queries/admin";
import { PageHeader, EmptyState } from "@/components/ui/dashboard-ui";
import { initials, formatDate } from "@/lib/utils";
import { StaffForm } from "./staff-form";
import { StaffActions } from "./staff-actions";
import { AttendancePanel } from "./attendance-panel";

export const metadata: Metadata = { title: "My Staff · Doctor" };

export default async function StaffPage() {
  const user = await requireRole(["doctor", "receptionist"]);
  const doctorId = resolvePracticeDoctorId(user);

  const [staff, practiceRoles] = await Promise.all([
    listPracticeReceptionists(doctorId),
    listPracticeRoleOptions(doctorId),
  ]);

  // Role name per staff member (first practice role assigned). Scoped to
  // this practice's role ids — no global table scan (F-06).
  const roleRows = await listRoleAssignments(practiceRoles.map((r) => r.id));
  const roleNameById = new Map(practiceRoles.map((r) => [r.id, r.name]));
  const roleOfStaff = new Map<number, string>();
  for (const rr of roleRows) {
    if (!roleOfStaff.has(rr.modelId)) {
      const name = roleNameById.get(rr.roleId);
      if (name) roleOfStaff.set(rr.modelId, name);
    }
  }

  // Zero-permission staff (redirect-loop fix follow-up): a team member whose
  // account resolves to no dashboard grant can open nothing after login.
  const permlessIds = await filterPermissionlessStaff(staff.map((s) => s.id));
  const permlessCount = staff.filter((s) => permlessIds.has(s.id)).length;

  return (
    <div>
      <PageHeader
        title="My staff"
        subtitle="Team members linked to your practice"
        action={<StaffForm practiceRoles={practiceRoles} />}
      />

      {permlessCount > 0 && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-900">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          {permlessCount} team member{permlessCount === 1 ? "" : "s"} below hold no dashboard
          permissions and cannot open any panel — assign them a role with grants.
        </div>
      )}

      {staff.length === 0 ? (
        <EmptyState
          icon={Users}
          title="No staff members yet"
          description="Add receptionists or other staff — they log in with their own account and get the permissions of their role."
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {staff.map((s) => (
            <div key={s.id} className="card p-5">
              <div className="flex items-center gap-3">
                <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-accent-100 text-brand-700 text-sm font-bold text-white">
                  {initials(s.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-1.5 truncate font-semibold text-ink">
                    {s.name}
                    {permlessIds.has(s.id) && (
                      <span
                        className="badge bg-red-100 text-red-700"
                        title="This account holds no dashboard permissions — it cannot open any panel."
                      >
                        No access
                      </span>
                    )}
                  </p>
                  <p className="truncate text-xs capitalize text-slate-400">
                    {roleOfStaff.get(s.id) ?? s.role}
                  </p>
                </div>
                <StaffActions staff={s} practiceRoles={practiceRoles} />
              </div>
              <div className="mt-4 space-y-1.5 border-t border-slate-100 pt-3 text-xs text-slate-500">
                <p>{s.email ?? "—"}</p>
                <p>{s.phone ?? "—"}</p>
                <p>Joined {formatDate(s.createdAt)}</p>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="mt-10">
        <AttendancePanel staff={staff} />
      </div>
    </div>
  );
}