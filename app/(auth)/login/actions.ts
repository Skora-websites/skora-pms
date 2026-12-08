"use server";

import { redirect } from "next/navigation";
import { and, eq, ne } from "drizzle-orm";
import crypto from "node:crypto";
import { db } from "@/lib/db";
import { registrationOtps, users } from "@/lib/db/schema";
import { verifyPassword } from "@/lib/auth/password";
import { setSessionCookie, getSessionUserId, destroySession } from "@/lib/auth/session";
import { getCurrentUser, getUserPermissions, homePathForRole } from "@/lib/auth/user";
import { doctorPathToReceptionist, firstPermittedDoctorPath } from "@/lib/auth/permissions";
import { authRateLimit } from "@/lib/security/rate-limit";
import { getClientIp } from "@/lib/security/ip";
import { audit } from "@/lib/security/audit-log";
import { loginSchema } from "@/lib/validation";
import { sendMailDetailed } from "@/lib/mail/send";
import { verifySignupOtp } from "../signup/otp-actions";

export type LoginState = { error: string | null };

export async function loginAction(
  _prev: LoginState,
  formData: FormData
): Promise<LoginState> {
  const parsed = loginSchema.safeParse({
    email: String(formData.get("email") ?? "").trim().toLowerCase(),
    password: String(formData.get("password") ?? ""),
  });

  if (!parsed.success) {
    const message = parsed.error.issues[0]?.message ?? "Invalid input.";
    return { error: message };
  }

  const { email, password } = parsed.data;

  // Two rate-limit dimensions (audit F-07): per-email stops single-source
  // spraying; per-IP stops distributed guessing against one known account.
  // The per-IP check fails open when the IP is unresolvable (no trusted
  // proxy header configured) — a shared "unknown" bucket would let one
  // client lock out every user on the deployment.
  const clientIp = await getClientIp();
  if (clientIp === "unknown") {
    // Per-IP throttling is inert without TRUSTED_PROXY_HEADER (the header is
    // unset in the default deployment). Only per-email throttling applies.
    console.warn(
      "[login] client IP unresolved (TRUSTED_PROXY_HEADER unset?) — per-IP login throttling is disabled; per-email throttling still applies."
    );
  }
  const ipCheck = await authRateLimit.loginIp(clientIp);
  if (!ipCheck.allowed) {
    const minutes = Math.ceil(ipCheck.retryAfterMs / 60_000);
    return { error: `Too many login attempts. Try again in ${minutes} minute(s).` };
  }

  const { allowed, retryAfterMs } = await authRateLimit.login(email);
  if (!allowed) {
    const minutes = Math.ceil(retryAfterMs / 60_000);
    return { error: `Too many login attempts. Try again in ${minutes} minute(s).` };
  }

  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      password: users.password,
      role: users.role,
      status: users.status,
    })
    .from(users)
    .where(eq(users.email, email));

  if (!user) {
    await audit.loginFailed({ email, reason: "no_account" });
    return { error: "Invalid email or password." };
  }

  const valid = await verifyPassword(password, user.password);
  if (!valid) {
    await audit.loginFailed({ email, userId: user.id, reason: "bad_password" });
    return { error: "Invalid email or password." };
  }

  if (user.status && user.status !== "active") {
    await audit.loginFailed({ email, userId: user.id, reason: "deactivated" });
    return { error: "This account has been deactivated. Contact support." };
  }

  // Stale-session hygiene: the credentials just submitted are authoritative.
  // A leftover session still in the cookie jar (e.g. the business-owner or
  // receptionist account from a previous login) must NOT decide where this
  // login lands — it used to: submitting doctor credentials while an owner
  // session was active bounced the doctor to /admin (or a receptionist
  // session sent them to /receptionist). Revoke whatever session exists,
  // then issue a fresh one; the redirects below are derived purely from the
  // account that was just authenticated. (Only reached after successful
  // verification, so a failed attempt never destroys an active session.)
  const existing = await getSessionUserId();
  if (existing) await destroySession();

  await setSessionCookie(user.id);
  // Successful login clears the failure counters — a legitimate user who
  // logs in/out several times in a row must not hit "too many attempts".
  authRateLimit.loginReset(email);
  authRateLimit.loginIpReset(clientIp);
  await audit.login(user.id, { email, role: user.role });

  // Doctor-side users land on their first PERMITTED page directly. Landing on
  // ROLE_HOME (/doctor) first makes the doctor layout redirect() during the
  // action's client-side RSC render, and in Next 16 that redirect-in-layout
  // during a server-action navigation never settles — the router re-fetches
  // the destination forever and the page stays blank. One hop avoids it.
  if (user.role === "doctor" || user.role === "receptionist") {
    const me = await getCurrentUser();
    const perms = me ? await getUserPermissions(user.id) : new Set<string>();
    const target = firstPermittedDoctorPath(perms);
    redirect(user.role === "receptionist" ? doctorPathToReceptionist(target) : target);
  }
  // Admin tier: land on /admin directly — ROLE_HOME would bounce through the
  // layout guard (same Next 16 redirect-in-layout hazard as above).
  if (user.role === "admin" || user.role === "manager") {
    redirect("/admin");
  }
  redirect(homePathForRole(user.role));
}

// ── OTP sign-in (audit round 2, item 9) ─────────────────────────────────────
// Passwordless email-code sign-in, primarily for staff who struggle with
// passwords. Shares the registration_otps table and the verify/throttle
// machinery with the signup flow: the table is a generic email-OTP store.

export type LoginOtpState = { error: string | null; sent?: boolean };

/** Send a sign-in OTP. Same delivery/invalidate discipline as signup: the
 * previous unused code stays valid until the new one is DELIVERED, and SMTP
 * failures roll the new row back with a plain-language error. */
export async function requestLoginOtp(
  _prev: LoginOtpState,
  formData: FormData
): Promise<LoginOtpState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { error: "Enter a valid email address first." };
  }

  const { allowed, retryAfterMs } = await authRateLimit.signup(`otp:${email}`);
  if (!allowed) {
    const minutes = Math.ceil(retryAfterMs / 60_000);
    return { error: `Too many OTP requests. Try again in ${minutes} minute(s).` };
  }

  const [user] = await db
    .select({ id: users.id, status: users.status })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  // Deliberately vague: the OTP screen must not confirm whether an account
  // exists (signup enumerates it, but sign-in must not).
  if (!user || (user.status && user.status !== "active")) {
    return { error: "If this email has an active account, the code is on its way. Check your inbox." };
  }

  const otp = String(crypto.randomInt(100000, 1000000));
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000);
  const [inserted] = await db
    .insert(registrationOtps)
    .values({ email, otp, expiresAt, used: false })
    .$returningId();

  const mail = await sendMailDetailed({
    to: email,
    subject: "Your SkoraCare sign-in code",
    text: `Your sign-in code is ${otp}. It is valid for 10 minutes. If you did not request it, ignore this email.`,
  });

  if (!mail.ok) {
    await db.delete(registrationOtps).where(eq(registrationOtps.id, Number(inserted.id)));
    if (mail.reason === "not_configured") {
      return {
        error:
          "Email delivery is not configured yet, so we could not send your code. Please contact support — the site administrator can enable it under Email Setup.",
      };
    }
    const detail = mail.error ? ` (SMTP: ${mail.error.slice(0, 140)})` : "";
    return {
      error: `We could not send the code email right now${detail}. Please try again in a moment — if it keeps failing, the site administrator should check Super Admin → Email Setup.`,
    };
  }

  // Delivered — invalidate every OTHER unused OTP for this email.
  await db
    .update(registrationOtps)
    .set({ used: true })
    .where(and(eq(registrationOtps.email, email), ne(registrationOtps.id, Number(inserted.id))));

  return { error: null, sent: true };
}

/** Verify the code and sign the account in (same landing rules as the
 * password login, so the Next 16 redirect-in-layout hazard stays avoided). */
export async function verifyLoginOtp(
  _prev: LoginOtpState,
  formData: FormData
): Promise<LoginOtpState> {
  const email = String(formData.get("email") ?? "").trim().toLowerCase();
  const code = String(formData.get("code") ?? "").trim();

  const clientIp = await getClientIp();
  const ipCheck = await authRateLimit.loginIp(clientIp);
  if (!ipCheck.allowed) {
    const minutes = Math.ceil(ipCheck.retryAfterMs / 60_000);
    return { error: `Too many attempts. Try again in ${minutes} minute(s).` };
  }

  const ok = await verifySignupOtp(email, code);
  if (!ok) {
    await audit.loginFailed({ email, reason: "bad_otp" });
    return { error: "That code is not valid (or it expired). Request a fresh one." };
  }

  const [user] = await db
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(eq(users.email, email))
    .limit(1);
  if (!user || (user.status && user.status !== "active")) {
    return { error: "This account is not available for sign-in. Contact support." };
  }

  const existing = await getSessionUserId();
  if (existing) await destroySession();

  await setSessionCookie(user.id);
  authRateLimit.loginReset(email);
  authRateLimit.loginIpReset(clientIp);
  await audit.login(user.id, { email, role: user.role, method: "otp" });

  if (user.role === "doctor" || user.role === "receptionist") {
    const me = await getCurrentUser();
    const perms = me ? await getUserPermissions(user.id) : new Set<string>();
    const target = firstPermittedDoctorPath(perms);
    redirect(user.role === "receptionist" ? doctorPathToReceptionist(target) : target);
  }
  if (user.role === "admin" || user.role === "manager") {
    redirect("/admin");
  }
  redirect(homePathForRole(user.role));
}
