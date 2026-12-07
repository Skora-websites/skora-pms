import type { Metadata } from "next";
import { Building2, ClipboardCheck, Mail, ShieldCheck } from "lucide-react";
import { PageHeader } from "@/components/marketing/page-header";
import { RegisterBusinessForm } from "./register-business-form";

export const metadata: Metadata = { title: "Register My Business" };

/**
 * Public "Register My Business" (owner audit §4): self-serve onboarding for
 * business owners who were not registered through the Super Admin. The
 * submission is saved as a pending request that the Super Admin reviews and
 * approves — the open internet never mints an owner account directly.
 */
export default function RegisterBusinessPage() {
  return (
    <>
      <PageHeader
        badge="For Clinics"
        title="Register your business"
        subtitle="Skip the back-and-forth — tell us about your practice and we'll activate your SkoraCares business dashboard within one business day."
      />

      <section className="py-20">
        <div className="mx-auto grid max-w-7xl gap-12 px-5 lg:grid-cols-[1fr_1.1fr] lg:px-8">
          <div className="space-y-5">
            {[
              {
                icon: Building2,
                title: "Your business, your clinics",
                body: "Register your practice with its first clinic — add branches, managers and staff later from your dashboard.",
              },
              {
                icon: ClipboardCheck,
                title: "What happens next",
                body: "Our team reviews your registration, then activates your business owner account and emails you the sign-in details.",
              },
              {
                icon: ShieldCheck,
                title: "No commitment",
                body: "Registration is free. Every plan starts with a trial — you only pay when you're ready to go live.",
              },
              {
                icon: Mail,
                title: "Questions first?",
                body: "Prefer to talk before registering? Book a free demo on our contact page or call +91 8178 8910 27.",
              },
            ].map((item) => (
              <div key={item.title} className="flex gap-4 rounded-2xl border border-brand-900/10 bg-white p-5 shadow-soft">
                <span className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700">
                  <item.icon className="h-5 w-5" />
                </span>
                <div>
                  <p className="text-sm font-semibold text-ink">{item.title}</p>
                  <p className="mt-1 text-sm text-ink-muted">{item.body}</p>
                </div>
              </div>
            ))}
          </div>

          <RegisterBusinessForm />
        </div>
      </section>
    </>
  );
}
