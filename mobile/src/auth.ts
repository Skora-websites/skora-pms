/**
 * Session management for the native app.
 *
 * The backend's `/api/mobile/session` route is the contract (JSON login with
 * the same rules as the web form: rate limits, collapsed errors, single
 * active session, audit). The session rides as the `skora_session` cookie;
 * the native client captures it from the login response's Set-Cookie header
 * and persists it in SecureStore — fetch on RN cannot manage a cookie jar,
 * so `src/api.ts` attaches it explicitly to every request.
 */
import * as SecureStore from "expo-secure-store";
import { api } from "./api";

const COOKIE_KEY = "medswift_session_cookie";
const COOKIE_NAME = "skora_session";

export type SessionUser = {
  id: number;
  name: string;
  role: string;
};

/** Restore a persisted session cookie at launch (root layout calls this). */
export async function restoreSession(): Promise<string | null> {
  const cookie = await SecureStore.getItemAsync(COOKIE_KEY);
  if (cookie) {
    // Lazy import avoids a circular import with api.ts at module init.
    const { setSessionCookie } = await import("./api");
    setSessionCookie(cookie);
  }
  return cookie;
}

/** Capture the session cookie off a login/logout response's Set-Cookie header. */
function extractSessionCookie(setCookie: string | null): string | null {
  if (!setCookie) return null;
  // RN may join multiple Set-Cookie headers; find ours.
  for (const part of setCookie.split(/,(?=[^;]+=)/)) {
    const m = part.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
    if (m) return `${COOKIE_NAME}=${m[1]}`;
  }
  return null;
}

export type LoginResult =
  | { ok: true; user: SessionUser; home: string }
  | { ok: false; error: string };

export async function login(email: string, password: string): Promise<LoginResult> {
  const res = await fetch(`${apiBaseUrl()}/api/mobile/session`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Client-Platform": Platform.select({ ios: "ios", android: "android", default: "android" })!,
    },
    body: JSON.stringify({ email, password }),
  });
  const json = (await res.json().catch(() => null)) as
    | { user?: SessionUser; home?: string; error?: string }
    | null;
  if (!res.ok || !json?.user) {
    return { ok: false, error: json?.error ?? `Login failed (${res.status})` };
  }
  const cookie = extractSessionCookie(res.headers.get("set-cookie"));
  if (cookie) {
    await SecureStore.setItemAsync(COOKIE_KEY, cookie);
    const { setSessionCookie } = await import("./api");
    setSessionCookie(cookie);
  }
  return { ok: true, user: json.user, home: json.home ?? "/" };
}

export async function logout(): Promise<void> {
  await api.delete("/api/mobile/session");
  await SecureStore.deleteItemAsync(COOKIE_KEY);
  const { setSessionCookie } = await import("./api");
  setSessionCookie(null);
}

/** GET /api/mobile/session — resolves the live identity (401 collapses to null). */
export async function whoAmI(): Promise<SessionUser | null> {
  const res = await api.get<SessionUser>("/api/mobile/session");
  return res.ok ? res.data : null;
}

import { Platform } from "react-native";
import Constants from "expo-constants";

function apiBaseUrl(): string {
  return (
    (Constants.expoConfig?.extra as { apiBaseUrl?: string } | undefined)?.apiBaseUrl ??
    "http://10.0.2.2:3000"
  );
}
