"use client";

import { Pencil, UserCheck, UserX, Wrench } from "lucide-react";
import { StatusBadge } from "@/components/ui/dashboard-ui";
import { formatDate, initials } from "@/lib/utils";

type UserRow = {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  role: string;
  status: string;
  createdAt: string | null;
  /** Zero effective permissions — shown as a red "No access" badge. */
  noPerms?: boolean;
  /** Clinic anchor (users.doctor_id) — null on a doctor/receptionist row means
      a floating account that resolves as its own standalone practice. */
  doctorId?: number | null;
};

/**
 * Mobile-only user list (< sm, hidden ≥ sm) for the super-admin users page.
 * One card per user — no table scroll.
 */
export function UsersList({
  users,
  currentUserId,
  onEdit,
  onToggle,
  onRepair,
  onAnchor,
  repairing,
  toggling,
}: {
  users: UserRow[];
  currentUserId: number;
  onEdit: (u: UserRow) => void;
  onToggle: (u: UserRow) => void;
  /** One-click restore of the default grant set ("No access" rows). */
  onRepair?: (u: UserRow) => void;
  /** Open the re-anchor modal for a floating ("No clinic") staff row. */
  onAnchor?: (u: UserRow) => void;
  repairing?: number | null;
  toggling: number | null;
}) {
  return (
    <div className="space-y-3 sm:hidden">
      {users.map((u) => (
        <div key={u.id} className="card p-4">
          <div className="flex items-start justify-between gap-2">
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-accent-100 text-brand-700 text-xs font-bold text-white">
                {initials(u.name)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">
                  {u.name}
                  {u.id === currentUserId && <span className="ml-1.5 text-xs font-medium text-brand-700">(you)</span>}
                </p>
                <p className="truncate text-xs text-slate-400">{u.email ?? "—"}</p>
              </div>
            </div>
            <StatusBadge status={u.status} />
          </div>
          <div className="mt-3 grid grid-cols-3 gap-2 text-xs">
            <div>
              <p className="text-slate-400">Role</p>
              <p className="badge bg-slate-100 capitalize text-slate-700">{u.role.replace(/_/g, " ")}</p>
              {u.noPerms && (
                <p className="badge mt-1 bg-red-100 text-red-700" title="This account holds no dashboard permissions.">
                  No access
                </p>
              )}
              {(u.role === "doctor" || u.role === "receptionist") && !u.doctorId && (
                <p
                  className="badge mt-1 bg-amber-100 text-amber-800"
                  title="No clinic anchor — this account resolves as its own standalone practice."
                >
                  No clinic
                </p>
              )}
            </div>
            <div>
              <p className="text-slate-400">Phone</p>
              <p className="font-medium text-slate-700">{u.phone ?? "—"}</p>
            </div>
            <div>
              <p className="text-slate-400">Joined</p>
              <p className="font-medium text-slate-700">{formatDate(u.createdAt)}</p>
            </div>
          </div>
          <div className="mt-3 flex items-center justify-end gap-2 border-t border-slate-100 pt-3">
            {onRepair && u.noPerms && (
              <button
                type="button"
                onClick={() => onRepair(u)}
                disabled={repairing === u.id}
                className="inline-flex items-center gap-1 rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs font-semibold text-amber-800 transition-colors hover:bg-amber-100 disabled:opacity-50"
                aria-label={`Repair dashboard access for ${u.name}`}
              >
                <Wrench className="h-4 w-4" />
                {repairing === u.id ? "Repairing…" : "Repair access"}
              </button>
            )}
            {onAnchor && (u.role === "doctor" || u.role === "receptionist") && !u.doctorId && (
              <button
                type="button"
                onClick={() => onAnchor(u)}
                className="rounded-lg border border-brand-200 bg-brand-50 px-2.5 py-2 text-xs font-semibold text-brand-800 transition-colors hover:bg-brand-100"
                aria-label={`Anchor ${u.name} to a clinic`}
              >
                Anchor
              </button>
            )}
            <button
              type="button"
              onClick={() => onEdit(u)}
              className="rounded-lg border border-slate-200 p-2 text-slate-500 transition-colors hover:border-brand-300 hover:text-brand-800"
              aria-label={`Edit ${u.name}`}
            >
              <Pencil className="h-4 w-4" />
            </button>
            {u.id !== currentUserId && u.role !== "super_admin" && (
              <button
                type="button"
                onClick={() => onToggle(u)}
                disabled={toggling === u.id}
                className={`rounded-lg border p-2 transition-colors disabled:opacity-50 ${
                  u.status === "active"
                    ? "border-red-200 text-red-600 hover:bg-red-50"
                    : "border-accent-200 text-accent-700 hover:bg-accent-50"
                }`}
                aria-label={u.status === "active" ? `Deactivate ${u.name}` : `Activate ${u.name}`}
              >
                {u.status === "active" ? <UserX className="h-4 w-4" /> : <UserCheck className="h-4 w-4" />}
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
