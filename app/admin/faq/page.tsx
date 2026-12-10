import type { Metadata } from "next";
import { requireAdminTier } from "@/lib/auth/guard";
import { PageHeader } from "@/components/ui/dashboard-ui";

export const metadata: Metadata = { title: "Help & FAQs · Business" };

/**
 * Static FAQ for the business-owner panel (live-site audit item 6 follow-up:
 /admin/help and /admin/faqs were 404 — the doctor panel had Help & FAQs but
 the admin tier didn't). Content only — no DB reads, no actions. Label-derived
 guesses (/admin/faqs, /admin/help) are aliased here via next.config redirects.
 */

const FAQS: { q: string; a: string }[] = [
  {
    q: "How does my business get activated?",
    a: "Registrations submitted through the public Register My Business form arrive as pending requests. A platform Super Admin reviews each one and activates your business owner account — you then receive your sign-in details by email.",
  },
  {
    q: "How do I add managers and staff?",
    a: "Open Clinic Staff from the sidebar. Managers start with the full clinic-operations module set and can be trimmed per module; receptionists work the front desk under their own panel. Every account you create signs in with its own credentials.",
  },
  {
    q: "How do I set up clinics and branches?",
    a: "Clinics are created from the Clinics page with address, phone and consultation fee, and linked to your business. Doctors are attached to clinics from their own panel — your dashboard reflects every scoped clinic automatically.",
  },
  {
    q: "Where do patient records come from?",
    a: "Every booking — online or walk-in at the front desk — creates or updates a registered patient record. You'll find them under Registrations, scoped across all doctors in your business.",
  },
  {
    q: "How do billing and expenses work?",
    a: "Patient Billing tracks invoices, payments and credit collection across your clinics; Expenses records income and expense categories with reports. Both are scoped to your business, with totals on your overview.",
  },
  {
    q: "What does the trial include?",
    a: "Every plan starts with a trial — you only pay when you're ready to go live. Your current plan and seat usage are shown on the business overview, and practice features stop when a plan expires until it is renewed.",
  },
  {
    q: "Something is broken or you need a hand?",
    a: "Raise a ticket under Support — describe the issue and the module it concerns. Tickets are triaged by the platform team, and you can reply on the ticket as work progresses.",
  },
];

export default async function AdminFaqPage() {
  await requireAdminTier("/admin/faq");

  return (
    <div>
      <PageHeader
        title="Help & FAQs"
        subtitle="Answers to the questions business owners ask most"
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
