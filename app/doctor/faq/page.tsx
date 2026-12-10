import type { Metadata } from "next";
import { requireRole } from "@/lib/auth/guard";
import { PageHeader } from "@/components/ui/dashboard-ui";

export const metadata: Metadata = { title: "Help & FAQs · Doctor" };

/**
 * Static FAQ for the doctor panel (PRD DASHBOARD_FEATURES §"FAQ" — planned at
 * /doctor/faq, IMPLEMENTATION_PLAN task "FAQs page"). Content only — no DB
 * reads, no actions — so the page stays client-safe and needs no data scope.
 * Label-derived guesses (/doctor/faqs, /doctor/help) are aliased here via
 * next.config redirects.
 */

const FAQS: { q: string; a: string }[] = [
  {
    q: "How do I book an appointment for a patient?",
    a: "Open Appointments from the sidebar, pick a date on the calendar, and choose an available time slot. Booked visits appear on the patient's record and, until a consultation is recorded, on the Upcoming Appointments list.",
  },
  {
    q: "Where do follow-ups and reminders live?",
    a: "Follow Ups shows every follow-up on your call list with its date and status. Mark one done after the call, or schedule a new follow-up from a consultation so it appears for reception on the reminder panel.",
  },
  {
    q: "How do I record a consultation?",
    a: "Open a booked appointment from Upcoming Appointments, capture symptoms, examination findings, diagnosis and medications, then start the consultation. This completes the visit and locks the appointment from re-booking.",
  },
  {
    q: "How do patients get their prescription?",
    a: "Every recorded consultation generates a prescription PDF. Download it from the Consultations list (PDF action) or from the consultation detail page, then share it with the patient directly.",
  },
  {
    q: "What is the Emergency (SOS) module?",
    a: "Emergency broadcasts live SOS dispatch offers. Accept a case to pick it up, track it under active cases, and review past cases afterwards. This module is hidden from receptionists by design.",
  },
  {
    q: "How do billing and expenses work?",
    a: "Billing tracks patient invoices and payments; Income & Expense records clinic income and expense with categories and reports. Both are scoped to your practice, and owners see the same records business-wide.",
  },
  {
    q: "How do I manage my staff and their access?",
    a: "My Staff adds receptionists and doctors to your practice; Roles & Permission controls which modules each role can open. Receptionists work the front desk under their own /receptionist/* panel.",
  },
  {
    q: "Something is broken or you need a hand?",
    a: "Raise a ticket under Support — describe the issue and attach the module it concerns. Tickets are triaged by the platform team and you can reply on the ticket as work progresses.",
  },
];

export default async function DoctorFaqPage() {
  await requireRole(["doctor", "receptionist"]);

  return (
    <div>
      <PageHeader
        title="Help & FAQs"
        subtitle="Answers to the questions clinic teams ask most"
      />

      <div className="space-y-3">
        {FAQS.map((f) => (
          <details key={f.q} className="card group px-5 py-4">
            <summary className="cursor-pointer list-none text-[15px] font-semibold text-ink marker:hidden">
              {f.q}
            </summary>
            <p className="mt-2.5 text-sm leading-relaxed text-slate-600">{f.a}</p>
          </details>
        ))}
      </div>
    </div>
  );
}
