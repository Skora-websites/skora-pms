"use client";

import { useActionState } from "react";
import { CheckCircle2, LifeBuoy } from "lucide-react";
import { createSupportTicket } from "@/app/doctor/actions";

const initialState = { error: null as string | null, success: false };

/**
 * Ticket-raising form for the admin-tier Support page (support audit §8).
 * Business owners and clinic managers file tickets against their own account;
 * the same server action the doctor panel uses stores them, and the
 * super-admin support queue picks them up.
 */
export function AdminNewTicketForm() {
  const [state, formAction, pending] = useActionState(createSupportTicket, initialState);

  if (state.success) {
    return (
      <div className="card h-fit p-7">
        <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Open a new ticket</h2>
        <div className="mt-5 rounded-2xl border border-accent-500/30 bg-accent-50 p-6 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-accent-600" />
          <h3 className="mt-3 font-display text-base font-bold text-ink">Ticket submitted!</h3>
          <p className="mt-1 text-sm text-ink-muted">
            Our support team will reply on this ticket — it now appears in the list below and
            with the platform support team.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="card h-fit p-7">
      <h2 className="text-[17px] font-semibold tracking-[-0.01em] text-ink">Open a new ticket</h2>
      <form action={formAction} className="mt-5 space-y-4">
        <div>
          <label htmlFor="admin-subject" className="label">
            Subject <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          <input id="admin-subject" name="subject" required minLength={3} maxLength={200} placeholder="Brief summary of the issue" className="input" />
        </div>
        <div>
          <label htmlFor="admin-message" className="label">
            Description <span aria-hidden="true" className="text-red-500">*</span>
          </label>
          <textarea id="admin-message" name="message" rows={5} required minLength={3} placeholder="Describe the issue in detail…" className="input resize-none" />
        </div>
        {state.error && (
          <p className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{state.error}</p>
        )}
        <button type="submit" disabled={pending} className="btn-primary w-full !rounded-xl !py-3">
          <LifeBuoy className="h-4 w-4" />
          {pending ? "Submitting…" : "Submit ticket"}
        </button>
      </form>
    </div>
  );
}
