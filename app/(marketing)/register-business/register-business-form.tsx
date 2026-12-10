"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { Building2, CheckCircle2 } from "lucide-react";
import { submitBusinessRegistration } from "./actions";

const initialState = { success: false, error: null as string | null };

/** Required-field label with the mandatory asterisk (owner audit §4.2). */
function Required({ label, htmlFor }: { label: string; htmlFor: string }) {
  return (
    <label htmlFor={htmlFor} className="label">
      {label} <span aria-hidden="true" className="text-red-500">*</span>
    </label>
  );
}

export function RegisterBusinessForm() {
  const [state, formAction, pending] = useActionState(submitBusinessRegistration, initialState);
  // "Is also a Doctor" (owner audit §3.2) — reveals the specialization and
  // qualification fields so the approved owner becomes a bookable doctor.
  const [alsoDoctor, setAlsoDoctor] = useState(false);
  // Server-side validation failures (rate limit, DB, schema rules the native
  // attributes cannot express) render this box — announced via role="alert"
  // and scrolled into view, because after React resets the uncontrolled form
  // fields an error parked at the bottom read as "nothing happened" (live-site
  // audit item 9: the tester's cleared form showed no clear result).
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (state.error) errorRef.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [state.error]);

  return (
    <div className="rounded-3xl border border-brand-900/10 bg-white p-8 shadow-soft">
      <div className="flex items-center gap-2.5">
        <span className="flex h-10 w-10 items-center justify-center rounded-2xl bg-brand-50 text-brand-700">
          <Building2 className="h-5 w-5" />
        </span>
        <h2 className="font-display text-2xl font-extrabold text-ink">Register My Business</h2>
      </div>
      <p className="mt-2 text-sm text-ink-muted">
        Set up your clinic on SkoraCares. Fields marked{" "}
        <span aria-hidden="true" className="font-semibold text-red-500">*</span> are required — our
        team reviews every registration and activates your business dashboard within one business day.
      </p>

      {state.success ? (
        <div className="mt-8 rounded-2xl border border-accent-500/30 bg-accent-50 p-8 text-center">
          <CheckCircle2 className="mx-auto h-12 w-12 text-accent-600" />
          <h3 className="mt-4 font-display text-lg font-bold text-ink">Registration received!</h3>
          <p className="mt-2 text-sm text-ink-muted">
            Thank you — your business registration has been saved. Our team will contact you
            within one business day to activate your account.
          </p>
        </div>
      ) : (
        <>
        {state.error && (
        <p
          ref={errorRef}
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-700"
        >
          <span className="font-semibold">Registration failed:</span> {state.error} — please review
          the highlighted fields and submit again.
        </p>
      )}
      <form action={formAction} className="mt-8 space-y-5" noValidate={false}>
          <fieldset className="space-y-4">
            <legend className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Owner
            </legend>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <Required label="Full name" htmlFor="owner_name" />
                <input id="owner_name" name="owner_name" required maxLength={100} placeholder="Dr. Ramesh Kumar" className="input mt-1" />
              </div>
              <div>
                <Required label="Email" htmlFor="owner_email" />
                <input id="owner_email" name="owner_email" type="email" required maxLength={255} placeholder="you@clinic.com" className="input mt-1" />
              </div>
              <div>
                <Required label="Phone number" htmlFor="owner_phone" />
                <input id="owner_phone" name="owner_phone" type="tel" required pattern="[0-9+ ]{7,20}" title="Phone number: 7–20 digits, optionally starting with + (e.g. +91 98765 43210)" placeholder="+91 98XXXXXXXX" className="input mt-1" />
              </div>
              <div>
                <label htmlFor="doctors_count" className="label">
                  Doctors in your practice <span className="text-xs font-normal text-slate-400">(optional)</span>
                </label>
                <input id="doctors_count" name="doctors_count" type="number" min={1} max={500} placeholder="e.g. 3" className="input mt-1" />
              </div>
            </div>

            {/* Is also a Doctor (owner audit §3.2) — same flag the super-admin
                onboarding form sets; approval creates a bookable owner-doctor. */}
            <label htmlFor="owner_is_doctor" className="flex items-start gap-3 rounded-xl border border-slate-200 bg-slate-50/60 px-4 py-3 text-sm text-slate-700">
              <input
                id="owner_is_doctor"
                name="owner_is_doctor"
                type="checkbox"
                checked={alsoDoctor}
                onChange={(e) => setAlsoDoctor(e.target.checked)}
                className="mt-0.5 h-4 w-4 accent-brand-700"
              />
              <span>
                <span className="font-semibold text-ink">I am also a doctor</span> — I will see
                patients at my own clinic and should be bookable there.
              </span>
            </label>

            {alsoDoctor && (
              <div className="grid gap-5 sm:grid-cols-2">
                <div>
                  <label htmlFor="owner_specialization" className="label">
                    Specialization <span className="text-xs font-normal text-slate-400">(optional)</span>
                  </label>
                  <input id="owner_specialization" name="owner_specialization" maxLength={255} placeholder="e.g. General Medicine" className="input mt-1" />
                </div>
                <div>
                  <label htmlFor="owner_qualification" className="label">
                    Qualification <span className="text-xs font-normal text-slate-400">(optional)</span>
                  </label>
                  <input id="owner_qualification" name="owner_qualification" maxLength={255} placeholder="e.g. MBBS, MD" className="input mt-1" />
                </div>
              </div>
            )}
          </fieldset>

          <fieldset className="space-y-4">
            <legend className="text-[11px] font-semibold uppercase tracking-wide text-slate-400">
              Business &amp; first clinic
            </legend>
            <div>
              <Required label="Business name" htmlFor="business_name" />
              <input id="business_name" name="business_name" required maxLength={255} placeholder="Kumar Health Group" className="input mt-1" />
            </div>
            <div className="grid gap-5 sm:grid-cols-2">
              <div>
                <Required label="Clinic name" htmlFor="clinic_name" />
                <input id="clinic_name" name="clinic_name" required maxLength={255} placeholder="Kumar Clinic — CP Branch" className="input mt-1" />
              </div>
              <div>
                <Required label="Clinic phone" htmlFor="clinic_phone" />
                <input id="clinic_phone" name="clinic_phone" type="tel" required pattern="[0-9+ ]{7,20}" title="Phone number: 7–20 digits, optionally starting with + (e.g. +91 11 1234 5678)" placeholder="+91 11XXXXXXXX" className="input mt-1" />
              </div>
            </div>
            <div>
              <Required label="Clinic address" htmlFor="clinic_address" />
              <input id="clinic_address" name="clinic_address" required maxLength={500} placeholder="Street, area, city, PIN" className="input mt-1" />
            </div>
            <div>
              <label htmlFor="message" className="label">
                Anything we should know? <span className="text-xs font-normal text-slate-400">(optional)</span>
              </label>
              <textarea
                id="message"
                name="message"
                rows={3}
                maxLength={2000}
                placeholder="Multiple branches, special requirements, how you heard about us…"
                className="input resize-none"
              />
            </div>
          </fieldset>

          <button
            type="submit"
            disabled={pending}
            className="btn-primary group w-full !rounded-xl !py-3.5 disabled:opacity-60"
          >
            {pending ? "Submitting…" : "Register My Business"}
          </button>
        </form>
        </>
      )}
    </div>
  );
}
