import { SignJWT, jwtVerify } from "jose";
import { cookies, headers } from "next/headers";
import { randomUUID } from "node:crypto";
import { and, eq, ne } from "drizzle-orm";
import { db } from "@/lib/db";
import { sessions } from "@/lib/db/schema";
import {
  SESSION_MAX_AGE_S,
  SESSION_IDLE_TIMEOUT_S,
  SESSION_ACTIVITY_REFRESH_S,
  DEVICE_TRUST_MODE,
} from "@/lib/config";
import { deviceBindingAllows } from "@/lib/auth/device-trust";
import { logger } from "@/lib/security/logger";

export const SESSION_COOKIE = "skora_session";

/**
 * Session lifetime in seconds — env-driven via lib/config (SESSION_MAX_AGE,
 * default 30 days). Single source of truth: the cookie maxAge and the JWT
 * expiry are both derived from it so they can never drift apart.
 */
export const SESSION_MAX_AGE = SESSION_MAX_AGE_S;

/** The session cookie's contract (specs/client-credential-security; change
 * task 5.2): httpOnly (never readable from JS), Secure in production,
 * SameSite=Lax, root path, maxAge bound to the session lifetime. ONE source
 * of truth — setSessionCookie, rotateSession and setSessionToken all set
 * from here, so a rotation can never silently diverge from the login
 * cookie's attributes. */
export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: SESSION_MAX_AGE,
  };
}

/**
 * Minimum secret length. HS256 signs with the raw key, so anything below this
 * is brute-forceable offline against a captured token.
 */
const MIN_SECRET_LENGTH = 32;

/**
 * Known-weak secrets that must never reach production. Mirrors the placeholder
 * shipped in .env.example so a copy-paste deployment fails loudly instead of
 * signing sessions with a publicly documented value.
 */
const REJECTED_SECRETS = new Set([
  "change-me-to-a-random-64-char-hex-string",
  "change-me",
  "secret",
  "dev-secret",
]);

/**
 * Resolves and validates the JWT signing secret.
 *
 * Throws on absent, short, or placeholder values. A weak secret is as bad as a
 * missing one — an attacker who can forge a session for any user id owns the
 * entire tenant, so validation is a hard failure, never a fallback.
 */
function getSecret(): Uint8Array {
  const secret = process.env.AUTH_SECRET?.trim();
  if (!secret) {
    throw new Error("AUTH_SECRET env var is not set");
  }
  if (REJECTED_SECRETS.has(secret)) {
    throw new Error(
      "AUTH_SECRET is still the placeholder value from .env.example. " +
        "Generate a real one with: openssl rand -hex 32"
    );
  }
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(`AUTH_SECRET must be at least ${MIN_SECRET_LENGTH} characters`);
  }
  return new TextEncoder().encode(secret);
}

export async function signSessionToken(userId: number, jti: string = randomUUID()) {
  return new SignJWT({ userId, jti })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .sign(getSecret());
}

/**
 * Record a server-side session row so sessions can be revoked (logout-all,
 * password change, admin kick). Capture the client IP and user agent at
 * issuance (audit F-10) — previously the columns were never written, so
 * token-theft attribution was impossible.
 */
export async function persistSession(
  userId: number,
  jti: string,
  device?: { deviceId: string; platform: string }
) {
  const now = Math.floor(Date.now() / 1000);
  let ipAddress: string | null = null;
  let userAgent: string | null = null;
  // Only request-scoped contexts have headers(); calls outside one (scripts,
  // background jobs) still record the session row.
  try {
    const { getClientIp } = await import("@/lib/security/ip");
    ipAddress = await getClientIp();
    const h = await headers();
    userAgent = h.get("user-agent")?.slice(0, 255) ?? null;
  } catch {
    /* no request scope */
  }
  try {
    await db.insert(sessions).values({
      id: jti,
      userId,
      payload: "{}",
      lastActivity: now,
      // Server-authoritative lifetime (specs/session-lifecycle): the DB row
      // decides expiry — the JWT's own exp stays a coarse first filter only.
      issuedAt: now,
      absoluteExpiresAt: now + SESSION_MAX_AGE,
      // Device binding when the client registered one (design D4); null for
      // web sessions and old app builds — additive, never a login requirement.
      deviceId: device?.deviceId ?? null,
      platform: device?.platform ?? null,
      ipAddress,
      userAgent,
    });
  } catch {
    // Duplicate jti (e.g. re-issued token) — safe to ignore.
  }
}

export async function revokeSession(jti: string) {
  try {
    await db.delete(sessions).where(eq(sessions.id, jti));
  } catch {
    // Non-fatal.
  }
}

export async function revokeAllSessionsForUser(userId: number) {
  try {
    await db.delete(sessions).where(eq(sessions.userId, userId));
  } catch {
    // Non-fatal.
  }
}

/** Revoke every session except the current one (e.g. after a password change). */
export async function revokeOtherSessionsForUser(userId: number, keepJti: string) {
  try {
    await db.delete(sessions).where(and(eq(sessions.userId, userId), ne(sessions.id, keepJti)));
  } catch {
    // Non-fatal.
  }
}

/** Current session's jti (or null when unauthenticated / invalid cookie). */
export async function getCurrentJti(): Promise<string | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getSecret());
    return typeof payload.jti === "string" ? payload.jti : null;
  } catch {
    return null;
  }
}

/** Reads + verifies the session cookie and returns the userId (or null). */
/**
 * The row-level session decision (specs/session-lifecycle; change task 7.1)
 * — PURE, so the read path's refusals are unit-testable without a request
 * scope. Given the fetched row and the current time, decide whether the
 * session still authorizes, and what maintenance it needs. The request-scoped
 * wrapper (getSessionUserId) applies this and performs the revocation.
 */
export function sessionRowDecision(
  row: { absoluteExpiresAt: number | string | null; lastActivity: number | string | null },
  nowS: number
): { valid: boolean; expiredAbsolute: boolean; expiredIdle: boolean } {
  // Server-authoritative absolute expiry: the ROW decides, so a token copy
  // cannot outlive it. A null bound (pre-0061 code path) falls back to the
  // JWT exp — represented here as "no absolute refusal".
  const absolute = Number(row.absoluteExpiresAt) || 0;
  const expiredAbsolute = absolute > 0 && nowS > absolute;

  // Idle timeout (audit F-10): a session unused past the window dies on its
  // next use — no idle session rides the full absolute TTL. last_activity is
  // unix SECONDS (int column).
  const last = Number(row.lastActivity) || 0;
  const expiredIdle = SESSION_IDLE_TIMEOUT_S > 0 && last > 0 && nowS - last > SESSION_IDLE_TIMEOUT_S;

  return { valid: !expiredAbsolute && !expiredIdle, expiredAbsolute, expiredIdle };
}

export async function getSessionUserId(): Promise<number | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getSecret());
    const userId = typeof payload.userId === "number" ? payload.userId : null;
    if (!userId) return null;

    // Server-side revocation check: if the jti was recorded, it must still exist.
    const jti = typeof payload.jti === "string" ? payload.jti : null;
    if (jti) {
      const [row] = await db
        .select({
          id: sessions.id,
          lastActivity: sessions.lastActivity,
          absoluteExpiresAt: sessions.absoluteExpiresAt,
          deviceId: sessions.deviceId,
        })
        .from(sessions)
        .where(eq(sessions.id, jti));
      if (!row) return null; // session revoked

      const nowS = Math.floor(Date.now() / 1000);

      const decision = sessionRowDecision(row, nowS);
      if (decision.expiredAbsolute || decision.expiredIdle) {
        void revokeSession(jti);
        return null;
      }

      // Device-bound session (specs/device-trust; design D4): a session
      // created on a registered device stays valid only while presented from
      // that device identity. strict refuses a mismatch; audit/off log the
      // downgrade and allow — the compatibility policy, never a lockout.
      if (row.deviceId) {
        const h = await headers();
        const presenting = h.get("x-device-id")?.trim() || null;
        const binding = deviceBindingAllows(DEVICE_TRUST_MODE, row.deviceId, presenting);
        if (!binding.allowed) {
          logger.warn("lib/auth/session", "device-bound session presented from a different device", {
            jti,
            boundDevice: row.deviceId.slice(0, 8),
            presentingDevice: presenting ? presenting.slice(0, 8) : null,
          });
          return null;
        }
        if (binding.downgraded) {
          logger.warn("lib/auth/session", "bound session presented without its device (audit mode)", {
            jti,
            boundDevice: row.deviceId.slice(0, 8),
          });
        }
      }

      // Throttled activity refresh (audit F-10): last_activity was written
      // once at issuance and never again. Fire-and-forget + fail-open — a
      // transient DB error must never log a live user out.
      const last = Number(row.lastActivity) || 0;
      if (nowS - last > SESSION_ACTIVITY_REFRESH_S) {
        void db
          .update(sessions)
          .set({ lastActivity: nowS })
          .where(eq(sessions.id, jti))
          .catch(() => undefined);
      }
    }
    return userId;
  } catch {
    return null;
  }
}

export async function setSessionCookie(
  userId: number,
  device?: { deviceId: string; platform: string }
) {
  const jti = randomUUID();
  const token = await signSessionToken(userId, jti);
  await persistSession(userId, jti, device);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, sessionCookieOptions());
  return jti;
}

/**
 * Rotate the current session after a sensitive-operation reauthentication
 * (specs/session-lifecycle; design D2/D9): a fresh session (new jti + row,
 * device binding carried over) is issued and the superseded one is revoked
 * in the same request, so the pre-rotation identifier stops authenticating
 * the moment the new cookie is issued.
 */
export async function rotateSession(
  userId: number,
  currentJti: string,
  device?: { deviceId: string; platform: string }
): Promise<string> {
  const newJti = await rotateSessionCore(userId, currentJti, device);
  const token = await signSessionToken(userId, newJti);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, sessionCookieOptions());
  return newJti;
}

/** The rotation core, without the cookie write (route handlers set the fresh
 * cookie from the same response; tests drive the row semantics directly). */
export async function rotateSessionCore(
  userId: number,
  currentJti: string,
  device?: { deviceId: string; platform: string }
): Promise<string> {
  const newJti = randomUUID();
  await persistSession(userId, newJti, device);
  await revokeSession(currentJti);
  return newJti;
}

/** The signed token for a session (reauthentication responses set the cookie
 * directly so the native client can capture it off Set-Cookie). */
export async function setSessionToken(userId: number, jti: string) {
  const token = await signSessionToken(userId, jti);
  const cookieStore = await cookies();
  cookieStore.set(SESSION_COOKIE, token, sessionCookieOptions());
}

export async function destroySession() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  if (token) {
    try {
      const { payload } = await jwtVerify(token, getSecret());
      const jti = typeof payload.jti === "string" ? payload.jti : null;
      if (jti) await revokeSession(jti);
    } catch {
      // Invalid token — just clear the cookie.
    }
  }
  cookieStore.delete(SESSION_COOKIE);
}
