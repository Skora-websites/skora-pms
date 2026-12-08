import type {
  ChangeEvent,
  ConcurrencyGuard,
  EntityName,
  ListQuery,
  ListResult,
} from "@skoracare/api-contracts";

/**
 * Web-side service layer for the shared `/api/v1/**` API.
 *
 * Every new web screen/service goes through these functions — no component
 * fetches `/api/v1/...` directly, mirroring the mobile app's `src/api.ts`
 * "single seam" rule. Same-origin fetch carries the `skora_session` cookie
 * automatically; no token handling lives in components.
 */

export type ApiResult<T> = { ok: true; data: T } | { ok: false; error: string; status: number };

async function request<T>(
  method: string,
  path: string,
  body?: unknown
): Promise<ApiResult<T>> {
  try {
    const res = await fetch(`/api/v1${path}`, {
      method,
      credentials: "include",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const json = (await res.json().catch(() => null)) as
      | { data?: T; error?: string; details?: unknown }
      | null;
    if (!res.ok) {
      const details =
        json?.details && Array.isArray(json.details)
          ? ` (${(json.details as { path: string; message: string }[])
              .map((i) => `${i.path}: ${i.message}`)
              .join("; ")})`
          : "";
      return { ok: false, error: (json?.error ?? `Request failed (${res.status})`) + details, status: res.status };
    }
    return { ok: true, data: (json?.data ?? (json as T)) };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Network error",
      status: 0,
    };
  }
}

function query(entity: EntityName, params: ListQuery): string {
  const sp = new URLSearchParams();
  if (params.page) sp.set("page", String(params.page));
  if (params.pageSize) sp.set("pageSize", String(params.pageSize));
  if (params.q) sp.set("q", params.q);
  if (params.sort) sp.set("sort", params.sort);
  if (params.order) sp.set("order", params.order);
  for (const [k, v] of Object.entries(params.filters ?? {})) sp.set(k, String(v));
  const qs = sp.toString();
  return `/${entity}${qs ? `?${qs}` : ""}`;
}

// ── CRUD service (one function set per entity, fully typed) ───────────────

export const crud = {
  list: <Row = Record<string, unknown>>(
    entity: EntityName,
    params: ListQuery = {}
  ): Promise<ApiResult<ListResult<Row>>> => request("GET", query(entity, params)),

  get: <Row = Record<string, unknown>>(
    entity: EntityName,
    id: number
  ): Promise<ApiResult<Row>> => request("GET", `/${entity}/${id}`),

  create: <Row = Record<string, unknown>>(
    entity: EntityName,
    body: Record<string, unknown>
  ): Promise<ApiResult<Row>> => request("POST", `/${entity}`, body),

  update: <Row = Record<string, unknown>>(
    entity: EntityName,
    id: number,
    body: Record<string, unknown> & ConcurrencyGuard
  ): Promise<ApiResult<Row>> => request("PUT", `/${entity}/${id}`, body),

  remove: (entity: EntityName, id: number): Promise<ApiResult<{ id: number }>> =>
    request("DELETE", `/${entity}/${id}`),

  changes: <Row = Record<string, unknown>>(
    entity: EntityName,
    since: string
  ): Promise<ApiResult<{ rows: Row[]; nextCursor: string }>> =>
    request("GET", `/${entity}/changes?since=${encodeURIComponent(since)}`),
};

// ── Live updates (SSE) — call once per mounted surface, clean up on unmount ─

export function subscribeToChanges(
  onEvent: (event: ChangeEvent) => void,
  onError?: () => void
): () => void {
  const es = new EventSource("/api/v1/events");
  es.addEventListener("change", (ev) => {
    try {
      onEvent(JSON.parse((ev as MessageEvent).data) as ChangeEvent);
    } catch {
      /* malformed event — skip */
    }
  });
  es.onerror = () => {
    // EventSource auto-reconnects; onError lets callers show a "reconnecting" hint.
    onError?.();
  };
  return () => es.close();
}
