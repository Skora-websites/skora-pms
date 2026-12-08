"use client";

import { useCallback, useEffect, useState } from "react";
import { Plus, RefreshCw, Trash2, Wifi, WifiOff } from "lucide-react";

import { crud, subscribeToChanges, type ApiResult } from "@/lib/crud/web-client";

type Medicine = {
  id: number;
  name: string;
  strength?: string | null;
  form?: string | null;
  unit?: string | null;
  quantityAvailable?: number | null;
  updatedAt?: string | null;
};

type Draft = { name: string; strength: string; form: string; unit: string; quantityAvailable: string };

const emptyDraft: Draft = { name: "", strength: "", form: "Tablet", unit: "mg", quantityAvailable: "0" };

/**
 * Live CRUD surface for the shared medicine catalogue. One write path —
 * `lib/crud/web-client.ts` — so validation (422), conflicts (409) and auth
 * (401/403) all surface with the API's own messages. An SSE subscription
 * re-pulls whenever ANY client (this browser, another web session, the
 * mobile app) changes a medicine, making mobile↔web sync visible.
 */
export function MedicineCatalogManager() {
  const [rows, setRows] = useState<Medicine[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Draft>(emptyDraft);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [banner, setBanner] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [live, setLive] = useState(false);
  const [remoteChanges, setRemoteChanges] = useState(0);

  const load = useCallback(async (query: string) => {
    setError(null);
    const res = await crud.list<Medicine>("medicines", { q: query || undefined, pageSize: 50, sort: "name", order: "asc" });
    if (res.ok) setRows(res.data.rows);
    else setError(res.error);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => void load(""), 0);
    return () => clearTimeout(t);
  }, [load]);

  // Live updates: any change to medicines (web or mobile) re-pulls the list.
  useEffect(() => {
    const unsub = subscribeToChanges(
      (event) => {
        if (event.entity !== "medicines") return;
        setRemoteChanges((n) => n + 1);
        setLive(true);
        void load(q);
      },
      () => setLive(false)
    );
    return unsub;
  }, [load, q]);

  const run = async (op: () => Promise<ApiResult<unknown>>, okText: string) => {
    setBusy(true);
    setBanner(null);
    const res = await op();
    setBusy(false);
    if (res.ok) {
      setBanner({ tone: "ok", text: okText });
      setEditingId(null);
      setDraft(emptyDraft);
      void load(q);
    } else {
      setBanner({ tone: "err", text: res.error });
      // A 409 means someone else edited first — refresh so the user sees
      // the current row and can merge their change on top.
      if (res.status === 409) void load(q);
    }
  };

  const create = () =>
    run(
      () =>
        crud.create("medicines", {
          name: draft.name.trim(),
          strength: draft.strength.trim() || null,
          form: draft.form.trim() || null,
          unit: draft.unit.trim() || null,
          quantityAvailable: Number(draft.quantityAvailable) || 0,
        }),
      `Added “${draft.name.trim()}”.`
    );

  const startEdit = (m: Medicine) => {
    setEditingId(m.id);
    setDraft({
      name: m.name,
      strength: m.strength ?? "",
      form: m.form ?? "",
      unit: m.unit ?? "",
      quantityAvailable: String(m.quantityAvailable ?? 0),
    });
    setBanner(null);
  };

  const update = (m: Medicine) =>
    run(
      () =>
        crud.update("medicines", m.id, {
          name: draft.name.trim(),
          strength: draft.strength.trim() || null,
          form: draft.form.trim() || null,
          unit: draft.unit.trim() || null,
          quantityAvailable: Number(draft.quantityAvailable) || 0,
          expectedUpdatedAt: m.updatedAt ?? undefined,
        }),
      `Saved “${draft.name.trim()}”.`
    );

  const remove = (m: Medicine) => {
    if (!window.confirm(`Delete “${m.name}”? This removes it for the mobile app too.`)) return;
    void run(() => crud.remove("medicines", m.id), `Deleted “${m.name}”.`);
  };

  const field =
    "w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-800 focus:border-teal-500 focus:outline-none";

  return (
    <div className="space-y-4">
      {/* Status strip */}
      <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
        <span
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ${
            live ? "bg-teal-50 text-teal-700" : "bg-slate-100 text-slate-500"
          }`}
        >
          {live ? <Wifi className="h-3.5 w-3.5" /> : <WifiOff className="h-3.5 w-3.5" />}
          {live ? "Live — syncing with mobile" : "Live updates off"}
        </span>
        {remoteChanges > 0 ? (
          <span className="text-xs text-slate-500">{remoteChanges} remote change(s) received</span>
        ) : null}
        <div className="relative min-w-[220px] flex-1">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") void load(q);
            }}
            placeholder="Search medicines…"
            className={field}
          />
        </div>
        <button
          type="button"
          onClick={() => void load(q)}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-600 hover:bg-slate-50"
        >
          <RefreshCw className="h-4 w-4" /> Reload
        </button>
      </div>

      {banner ? (
        <div
          className={`rounded-xl px-4 py-3 text-sm ${
            banner.tone === "ok" ? "bg-teal-50 text-teal-800" : "bg-rose-50 text-rose-700"
          }`}
        >
          {banner.text}
        </div>
      ) : null}

      {/* Create form */}
      <div className="rounded-2xl border border-slate-100 bg-white p-4 shadow-sm">
        <div className="mb-3 flex items-center gap-2 text-sm font-medium text-slate-700">
          <Plus className="h-4 w-4 text-teal-600" /> Add medicine
        </div>
        <div className="grid gap-2 sm:grid-cols-6">
          <input
            className={`${field} sm:col-span-2`}
            placeholder="Name *"
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
          <input
            className={field}
            placeholder="Strength"
            value={draft.strength}
            onChange={(e) => setDraft({ ...draft, strength: e.target.value })}
          />
          <input
            className={field}
            placeholder="Form"
            value={draft.form}
            onChange={(e) => setDraft({ ...draft, form: e.target.value })}
          />
          <input
            className={field}
            placeholder="Unit"
            value={draft.unit}
            onChange={(e) => setDraft({ ...draft, unit: e.target.value })}
          />
          <input
            className={field}
            placeholder="Stock"
            inputMode="numeric"
            value={draft.quantityAvailable}
            onChange={(e) => setDraft({ ...draft, quantityAvailable: e.target.value })}
          />
        </div>
        <button
          type="button"
          disabled={busy || !draft.name.trim()}
          onClick={() => void create()}
          className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50"
        >
          <Plus className="h-4 w-4" /> Add to shared catalog
        </button>
      </div>

      {/* Rows */}
      {rows === null && !error ? <div className="p-6 text-sm text-slate-500">Loading…</div> : null}
      {error ? <div className="rounded-xl bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div> : null}
      {rows?.length === 0 ? (
        <div className="p-6 text-sm text-slate-500">No medicines yet — add the first one above.</div>
      ) : null}

      <div className="space-y-2">
        {(rows ?? []).map((m) =>
          editingId === m.id ? (
            <div key={m.id} className="rounded-2xl border border-teal-200 bg-teal-50/40 p-4 shadow-sm">
              <div className="grid gap-2 sm:grid-cols-6">
                <input
                  className={`${field} sm:col-span-2`}
                  value={draft.name}
                  onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                />
                <input className={field} value={draft.strength} onChange={(e) => setDraft({ ...draft, strength: e.target.value })} />
                <input className={field} value={draft.form} onChange={(e) => setDraft({ ...draft, form: e.target.value })} />
                <input className={field} value={draft.unit} onChange={(e) => setDraft({ ...draft, unit: e.target.value })} />
                <input
                  className={field}
                  inputMode="numeric"
                  value={draft.quantityAvailable}
                  onChange={(e) => setDraft({ ...draft, quantityAvailable: e.target.value })}
                />
              </div>
              <div className="mt-3 flex gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void update(m)}
                  className="rounded-lg bg-teal-600 px-4 py-2 text-sm font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(null);
                    setDraft(emptyDraft);
                  }}
                  className="rounded-lg border border-slate-200 px-4 py-2 text-sm text-slate-600 hover:bg-white"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : (
            <div
              key={m.id}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-slate-100 bg-white p-4 shadow-sm"
            >
              <div className="min-w-[180px] flex-1">
                <div className="text-sm font-semibold text-ink">
                  {m.name}
                  {m.strength ? ` ${m.strength}${m.unit ? ` ${m.unit}` : ""}` : ""}
                </div>
                <div className="text-xs text-slate-500">
                  {m.form ?? "—"} · stock {m.quantityAvailable ?? 0}
                  {m.updatedAt ? ` · updated ${new Date(m.updatedAt).toLocaleString()}` : ""}
                </div>
              </div>
              <button
                type="button"
                onClick={() => startEdit(m)}
                className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-600 hover:bg-slate-50"
              >
                Edit
              </button>
              <button
                type="button"
                onClick={() => remove(m)}
                className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-3 py-1.5 text-sm text-rose-600 hover:bg-rose-50"
              >
                <Trash2 className="h-4 w-4" /> Delete
              </button>
            </div>
          )
        )}
      </div>
    </div>
  );
}
