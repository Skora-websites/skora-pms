"use client";

import { useActionState, useEffect, useState } from "react";
import { LogIn, Mail, ShieldAlert } from "lucide-react";
import { loginAction, requestLoginOtp, verifyLoginOtp, type LoginOtpState } from "./actions";

const initialState = { error: null as string | null };
const RESEND_COOLDOWN_SECONDS = 60;

export function LoginForm() {
  const [mode, setMode] = useState<"password" | "otp">("password");

  return (
    <div className="mt-8">
      {/* Mode toggle — password is the default; email-code sign-in (OTP) is
          the accessible alternative for staff who struggle with passwords. */}
      <div className="mb-5 grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-50 p-1">
        <button
          type="button"
          onClick={() => setMode("password")}
          aria-pressed={mode === "password"}
          className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
            mode === "password" ? "bg-white text-brand-800 shadow-sm" : "text-slate-500 hover:text-ink"
          }`}
        >
          Password
        </button>
        <button
          type="button"
          onClick={() => setMode("otp")}
          aria-pressed={mode === "otp"}
          className={`flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-semibold transition-colors ${
            mode === "otp" ? "bg-white text-brand-800 shadow-sm" : "text-slate-500 hover:text-ink"
          }`}
        >
          <Mail className="h-4 w-4" />
          Email code
        </button>
      </div>

      {mode === "password" ? <PasswordForm /> : <OtpForm />}
    </div>
  );
}

function PasswordForm() {
  const [state, formAction, pending] = useActionState(loginAction, initialState);
  const [lastError, setLastError] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  if (state.error !== lastError) {
    setLastError(state.error);
    setDismissed(false);
  }
  const visibleError = state.error && !dismissed ? state.error : null;

  return (
    <form action={formAction} className="space-y-5">
      <div>
        <label htmlFor="email" className="label">
          Email address
        </label>
        <input
          id="email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@clinic.com"
          className="input"
          onInput={() => setDismissed(true)}
        />
      </div>
      <div>
        <label htmlFor="password" className="label">
          Password
        </label>
        <input
          id="password"
          name="password"
          type="password"
          required
          autoComplete="current-password"
          placeholder="••••••••"
          className="input"
          onInput={() => setDismissed(true)}
        />
      </div>

      {visibleError && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-red-800">Wrong login information</p>
            <p className="mt-0.5 text-sm text-red-700">{visibleError}</p>
          </div>
        </div>
      )}

      <button
        type="submit"
        disabled={pending}
        className="btn-primary group w-full !rounded-xl !py-3.5 disabled:opacity-60"
      >
        {pending ? "Signing in…" : "Sign in"}
        {!pending && <LogIn className="h-4 w-4" />}
      </button>
    </form>
  );
}

function OtpForm() {
  const [requestState, requestAction, requesting] = useActionState(requestLoginOtp, { error: null, sent: false } as LoginOtpState);
  const [verifyState, verifyFormAction, verifying] = useActionState(verifyLoginOtp, initialState);
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [resendIn, setResendIn] = useState(0);

  // When the code is delivered, move to the verify step + start the cooldown.
  // Render-phase state adjustment (the React-documented "derive state from
  // props" pattern) instead of a setState-in-effect — same approach the
  // password form's alert re-arm uses.
  if (requestState.sent && !requestState.error && !sentTo) {
    setSentTo(email || "your inbox");
    setResendIn(RESEND_COOLDOWN_SECONDS);
  }

  // Tick the resend cooldown down once per second.
  useEffect(() => {
    if (resendIn <= 0) return;
    const t = setTimeout(() => setResendIn((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [resendIn]);

  const error = (sentTo ? verifyState.error : requestState.error) ?? null;

  if (sentTo) {
    return (
      <div className="space-y-5">
        <form action={verifyFormAction} className="space-y-5">
          <input type="hidden" name="email" value={sentTo} />
          <div className="rounded-xl bg-brand-50 px-4 py-3 text-sm text-brand-900">
            We sent a 6-digit code to <span className="font-semibold">{sentTo}</span>. It is valid
            for 10 minutes.
          </div>
          <div>
            <label htmlFor="code" className="label">
              Sign-in code <span aria-hidden="true" className="text-red-500">*</span>
            </label>
            <input
              id="code"
              name="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              placeholder="000000"
              className="input text-center text-lg tracking-[0.4em]"
            />
          </div>

          {verifyState.error && (
            <div
              role="alert"
              aria-live="assertive"
              className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3"
            >
              <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
              <p className="text-sm text-red-700">{verifyState.error}</p>
            </div>
          )}

        <button
          type="submit"
          disabled={verifying}
          className="btn-primary w-full !rounded-xl !py-3.5 disabled:opacity-60"
        >
          {verifying ? "Verifying…" : "Verify & sign in"}
        </button>
          <div className="text-xs">
            <button
              type="button"
              onClick={() => setSentTo(null)}
              className="font-semibold text-slate-400 hover:text-brand-700"
            >
              Use a different email
            </button>
          </div>
        </form>

        {/* Resend lives in its OWN form so it re-runs the request action; the
            cooldown throttles it and a delivered resend invalidates the
            previous code. */}
        <form action={requestAction} className="text-right text-xs">
          <input type="hidden" name="email" value={sentTo} />
          <button
            type="submit"
            disabled={resendIn > 0 || requesting}
            className="font-semibold text-brand-700 hover:text-brand-600 disabled:opacity-50 disabled:text-slate-400"
          >
            {resendIn > 0 ? `Resend code in ${resendIn}s` : "Resend code"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <form action={requestAction} className="space-y-5">
      <div>
        <label htmlFor="login_email" className="label">
          Email address
        </label>
        <input
          id="login_email"
          name="email"
          type="email"
          required
          autoComplete="email"
          placeholder="you@clinic.com"
          className="input"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <p className="text-xs text-slate-400">
        We&rsquo;ll email you a 6-digit code — no password needed. Works for every account
        with a verified email.
      </p>

      {error && (
        <div
          role="alert"
          aria-live="assertive"
          className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 px-4 py-3"
        >
          <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-red-600" aria-hidden="true" />
          <p className="text-sm text-red-700">{error}</p>
        </div>
      )}

      <button
        type="submit"
        disabled={requesting}
        className="btn-primary w-full !rounded-xl !py-3.5 disabled:opacity-60"
      >
        <Mail className="h-4 w-4" />
        {requesting ? "Sending code…" : "Email me a sign-in code"}
      </button>
    </form>
  );
}
