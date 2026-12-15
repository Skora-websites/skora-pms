"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { LogOut, Monitor } from "lucide-react";

type AccountSession = {
  id: string;
  isCurrent: boolean;
  deviceLabel: string;
  platform: string | null;
  ipAddress: string | null;
  lastActivity: number;
  issuedAt: number | null;
};

function when(unix: number | null): string {
  if (!unix) return "—";
  return new Date(unix * 1000).toLocaleString();
}

/**
 * Active sessions (specs/session-lifecycle; change task 4.4): the browser
 * shell's equivalent of the mobile sessions screen — list the account's
 * sessions, revoke any of them. Calls the same user-scoped mobile session
 * endpoints with SameSite=on (the panel shares the session cookie, and the
 * foreign-origin refusal the CSRF guard enforces is satisfied by same-origin
 * fetches).
 */
export function SessionsPanel() {
  const [sessions, setSessions] = useState<AccountSession[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/mobile/session/sessions");
    if (!res.ok) {
      setError("Could not load your sessions.");
      return;
    }
    const body = (await res.json()) as { data?: { sessions?: AccountSession[]; currentSessionId?: string | null } };
    setSessions(body.data?.sessions ?? []);
    setError(null);
  }, []);

  // load() sets state only after its await, never synchronously in the effect
  // (the local async wrapper is the pattern the lint rule asks for).
  useEffect(() => {
    const loadSessions = async () => {
      await load();
    };
    void loadSessions();
  }, [load]);

  const revoke = (s: AccountSession) => {
    if (
      !confirm(
        s.isCurrent
          ? "Revoke THIS browser's session? You will be signed out."
          : `Revoke the session on ${s.deviceLabel}? That device signs out on its next request.`
      )
    )
      return;
    setBusyId(s.id);
    startTransition(async () => {
      const res = await fetch(`/api/mobile/session/sessions/${s.id}`, { method: "DELETE" });
      setBusyId(null);
      if (res.ok) {
        if (s.isCurrent) window.location.href = "/login";
        else void load();
      } else {
        setError("Could not revoke that session.");
      }
    });
  };

  return (
    <div className="card p-6">
      <h2 className="flex items-center gap-2 font-display text-lg font-bold text-ink">
        <Monitor className="h-5 w-5 text-brand-700" /> Active sessions
      </h2>
      <p className="mt-1 text-sm text-slate-500">
        Devices signed in to your account. Revoking one signs that device out on its next request.
      </p>
      {error ? <p className="mt-3 text-sm text-red-600">{error}</p> : null}
      <div className="mt-4 divide-y divide-slate-100">
        {sessions === null ? (
          <p className="py-3 text-sm text-slate-400">Loading…</p>
        ) : sessions.length === 0 ? (
          <p className="py-3 text-sm text-slate-400">No active sessions.</p>
        ) : (
          sessions.map((s) => (
            <div key={s.id} className="flex items-center justify-between gap-4 py-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-ink">
                  {s.deviceLabel}
                  {s.isCurrent ? " · this browser" : ""}
                </p>
                <p className="text-xs text-slate-400">
                  {s.platform ?? "web"} · last active {when(s.lastActivity)}
                  {s.ipAddress ? ` · ${s.ipAddress}` : ""}
                </p>
              </div>
              <button
                type="button"
                disabled={pending && busyId === s.id}
                onClick={() => revoke(s)}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-semibold text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:opacity-50"
              >
                <LogOut className="h-3.5 w-3.5" />
                {pending && busyId === s.id ? "Revoking…" : "Revoke"}
              </button>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
