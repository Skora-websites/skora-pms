"use client";

import { useEffect, useRef } from "react";
import { useRouter } from "next/navigation";
import { RefreshCw, Wifi } from "lucide-react";

import { subscribeToChanges } from "@/lib/crud/web-client";
import type { EntityName } from "@skoracare/api-contracts";

/**
 * Live-sync beacon for server-rendered admin pages.
 *
 * Mounts an SSE subscription to the shared change stream and calls
 * `router.refresh()` (debounced) whenever ANY connected client — another web
 * session or the React Native app — changes one of `entities`. The page's
 * server data re-renders with fresh MySQL rows; no server-action or query
 * changes are needed in the page itself.
 *
 * First used on /admin/appointments (web ↔ mobile appointment sync).
 */
export function LiveSyncReloader({
  entities,
  label = "Live — syncing with the mobile app",
}: {
  entities: EntityName[];
  label?: string;
}) {
  const router = useRouter();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const count = useRef(0);

  useEffect(() => {
    const unsub = subscribeToChanges(
      (event) => {
        if (!entities.includes(event.entity)) return;
        count.current += 1;
        // Debounce bursts (a bulk operation fans out one event per row).
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => router.refresh(), 400);
      },
      () => {
        /* EventSource auto-reconnects; nothing to do for a refresh-only beacon */
      }
    );
    return () => {
      if (timer.current) clearTimeout(timer.current);
      unsub();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, entities.join(",")]);

  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 px-2.5 py-1 text-xs font-medium text-slate-500">
      <Wifi className="h-3.5 w-3.5 text-teal-600" />
      {label}
      <RefreshCw className="h-3 w-3 opacity-60" />
    </span>
  );
}
