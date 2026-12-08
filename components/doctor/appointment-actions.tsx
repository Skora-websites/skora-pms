"use client";

import { useTransition } from "react";
import {
  CalendarCheck,
  DoorOpen,
  XCircle,
  ClipboardList,
  Pencil,
  Trash2,
  CheckCircle2,
  UserX,
} from "lucide-react";
import { updateAppointmentStatus } from "@/app/doctor/actions";
import { cancelAppointment, completeAppointment, deleteAppointment, checkInAppointment, markNoShowAppointment } from "@/app/doctor/appointments/actions";
import Link from "next/link";

export function AppointmentRowActions({
  appointmentId,
  status,
  // consentFile was accepted for the (now removed) "View consent form" row
  // action — kept in the type so callers don't break, no longer destructured.
  showConsultLink = true,
  editBaseHref = "/doctor/appointments",
  consultBaseHref = "/doctor/consultations",
  // Action-button gates (roles/permissions audit §2.4): each control maps to
  // the child permission its server action enforces, so a role never sees a
  // button that would fail. Defaults keep the component usable without the
  // flags (owner-tier bypass call sites).
  canEdit = true,
  canComplete = true,
  canCancel = true,
  canDelete = true,
}: {
  appointmentId: number;
  status: string;
  consentFile?: string | null;
  /** Consultations are a doctor-facing module — the receptionist panel hides the shortcut. */
  showConsultLink?: boolean;
  /** Panel prefix for the edit page (admin tier uses /admin/appointments). */
  editBaseHref?: string;
  /**
   * Panel prefix for the consultation detail page. Shared by /doctor and
   * /admin/appointments, so it must be passed rather than hardcoded — a
   * literal /doctor path bounced owners out of their own panel (audit H7).
   */
  consultBaseHref?: string;
  /** "appointments-edit" — gates confirm, edit, check-in and no-show. */
  canEdit?: boolean;
  /** "appointments-complete". */
  canComplete?: boolean;
  /** "appointments-cancel". */
  canCancel?: boolean;
  /** "appointments-delete". */
  canDelete?: boolean;
}) {
  const [pending, startTransition] = useTransition();

  const act = (next: string) =>
    startTransition(() => updateAppointmentStatus(appointmentId, next));

  const cancel = () =>
    startTransition(async () => {
      await cancelAppointment(appointmentId);
    });

  const complete = () =>
    startTransition(async () => {
      await completeAppointment(appointmentId);
    });

  const checkIn = () =>
    startTransition(async () => {
      await checkInAppointment(appointmentId);
    });

  const noShow = () =>
    startTransition(async () => {
      await markNoShowAppointment(appointmentId);
    });

  const remove = () => {
    if (!window.confirm("Delete this appointment permanently?")) return;
    startTransition(async () => {
      await deleteAppointment(appointmentId);
    });
  };

  return (
    <div className="flex items-center justify-end gap-1.5">
      {canEdit && status === "pending" && (
        <button
          disabled={pending}
          onClick={() => act("confirmed")}
          title="Confirm"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-accent-200 text-accent-700 transition-colors hover:bg-accent-50 disabled:opacity-50"
        >
          <CalendarCheck className="h-4 w-4" />
        </button>
      )}

      {/* Consent was removed from the appointments flow (audit round 2, item 4):
          the "View consent form" action is gone from appointment rows. */}

      {status === "completed" && (
        <span className="flex h-8 items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="h-4 w-4" /> Done
        </span>
      )}

      {showConsultLink && status !== "completed" && status !== "cancelled" && status !== "pending_consent" && (
        <Link
          href={`${consultBaseHref}/${appointmentId}`}
          title="Open the consultation — record findings and Add Prescription here"
          className="flex h-8 items-center gap-1 rounded-lg border border-brand-200 bg-brand-50 px-2 text-brand-800 transition-colors hover:bg-brand-100"
        >
          <ClipboardList className="h-4 w-4" />
          {/* Labeled on wide screens: "Add Prescription" lives inside the
              consultation page — the entry point must not be a guessy icon
              (audit round 2, item 10). */}
          <span className="hidden text-[11px] font-semibold lg:inline">Consult</span>
        </Link>
      )}

      {canEdit && status !== "cancelled" && status !== "completed" && (
        <Link
          href={`${editBaseHref}/${appointmentId}/edit`}
          title="Edit"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition-colors hover:bg-slate-50"
        >
          <Pencil className="h-4 w-4" />
        </Link>
      )}

      {canComplete && status !== "cancelled" && status !== "completed" && status !== "pending_consent" && (
        <button
          disabled={pending}
          onClick={complete}
          title="Mark completed"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-emerald-200 text-emerald-700 transition-colors hover:bg-emerald-50 disabled:opacity-50"
        >
          <CheckCircle2 className="h-4 w-4" />
        </button>
      )}

      {canEdit && (status === "confirmed" || status === "pending") && (
        <button
          disabled={pending}
          onClick={checkIn}
          title="Check in"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-sky-200 text-sky-700 transition-colors hover:bg-sky-50 disabled:opacity-50"
        >
          <DoorOpen className="h-4 w-4" />
        </button>
      )}

      {canEdit && status !== "cancelled" && status !== "completed" && status !== "no_show" && (
        <button
          disabled={pending}
          onClick={noShow}
          title="Mark no-show"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-amber-200 text-amber-700 transition-colors hover:bg-amber-50 disabled:opacity-50"
        >
          <UserX className="h-4 w-4" />
        </button>
      )}

      {canCancel && status !== "cancelled" && status !== "completed" && (
        <button
          disabled={pending}
          onClick={cancel}
          title="Cancel"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-rose-200 text-rose-600 transition-colors hover:bg-rose-50 disabled:opacity-50"
        >
          <XCircle className="h-4 w-4" />
        </button>
      )}

      {canDelete && status !== "completed" && (
        <button
          disabled={pending}
          onClick={remove}
          title="Delete"
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 text-slate-400 transition-colors hover:border-rose-200 hover:bg-rose-50 hover:text-rose-600 disabled:opacity-50"
        >
          <Trash2 className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

