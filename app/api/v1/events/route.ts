import type { NextRequest } from "next/server";

import { requireApiRole } from "@/lib/auth/guard";
import { redirectError } from "@/app/api/mobile/_helpers";
import { can, getEntity } from "@/lib/crud/registry";
import { subscribeChange } from "@/lib/crud/events";

/**
 * `GET /api/v1/events` — Server-Sent Events stream of change events for the
 * WEB app (live updates without polling). The mobile app deliberately does
 * NOT use SSE: it re-fetches on foreground/push nudge and pulls
 * `/api/v1/:entity/changes` with its stored cursor, which survives dead
 * zones and app kills.
 *
 * Each connection holds one Redis subscriber (or joins the in-process bus);
 * events for entities the caller cannot read are filtered out BEFORE the
 * stream writes them, and each event is reduced to {entity, op, at} — the
 * row id and origin instance are stripped (audit run-1, finding
 * events-stream-cross-tenant-id-leak): the fan-out channel is global across
 * tenants, so a raw event would disclose other tenants' row ids to any
 * staff subscriber. The web consumer (components/live-sync-reloader.tsx)
 * triggers a debounced router.refresh() per matching entity and never reads
 * the id, so the reduced shape loses nothing.
 */

export const dynamic = "force-dynamic";

const ALL_ROLES = ["admin", "manager", "doctor", "receptionist", "super_admin"];

export async function GET(request: NextRequest) {
  try {
    const user = await requireApiRole(ALL_ROLES);
    if (user instanceof Response) return user;

    const encoder = new TextEncoder();
    let unsubscribe: (() => void) | null = null;
    let heartbeat: ReturnType<typeof setInterval> | null = null;

    const stream = new ReadableStream({
      start(controller) {
        const send = (line: string) => {
          try {
            controller.enqueue(encoder.encode(line));
          } catch {
            /* stream already closed */
          }
        };
        send(`retry: 5000\n\n`);
        send(`: connected\n\n`);

        unsubscribe = subscribeChange((event) => {
          const cfg = getEntity(event.entity);
          if (!cfg || !can(cfg, "list", user.role)) return; // row-level rules may hide it
          // Reduce before the wire: no row id, no origin instance — the
          // global fan-out must not leak cross-tenant identifiers.
          const reduced = { entity: event.entity, op: event.op, at: event.at };
          send(`event: change\ndata: ${JSON.stringify(reduced)}\n\n`);
        });

        heartbeat = setInterval(() => send(`: ping\n\n`), 30_000);

        request.signal.addEventListener("abort", () => {
          unsubscribe?.();
          if (heartbeat) clearInterval(heartbeat);
          try {
            controller.close();
          } catch {
            /* already closed */
          }
        });
      },
      cancel() {
        unsubscribe?.();
        if (heartbeat) clearInterval(heartbeat);
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      },
    });
  } catch (err) {
    const redirect = redirectError(err);
    if (redirect) return redirect;
    return new Response("Internal error", { status: 500 });
  }
}
