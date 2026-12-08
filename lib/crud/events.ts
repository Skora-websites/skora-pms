import "server-only";

import { EventEmitter } from "node:events";

import { redisClient, redisConfigured } from "@/lib/redis";
import type { ChangeEvent } from "@skoracare/api-contracts";

/**
 * Change-event fan-out for mobile↔web synchronization.
 *
 * Every successful write publishes a `ChangeEvent` on:
 *   - Redis pub/sub channel `skora:crud` when REDIS_URL is set (bridges
 *     across instances — the web SSE hub on node A hears a write made on
 *     node B), or
 *   - an in-process EventEmitter when it is not (single-instance is a
 *     supported configuration, same policy as lib/redis.ts).
 *
 * Consumers:
 *   - `/api/v1/events` (SSE) streams matching events to web clients → live UI.
 *   - The mobile app does NOT hold a socket: it re-fetches changed entities on
 *     foreground / push nudge, and pulls `GET /api/v1/:entity/changes` with its
 *     stored cursor. Conflict resolution is last-write-wins with an optional
 *     `expectedUpdatedAt` optimistic guard (see engine.ts).
 */

export const CRUD_CHANNEL = "skora:crud";

const bus = new EventEmitter();
bus.setMaxListeners(100);

const instanceId = Math.random().toString(36).slice(2, 8);

export async function publishChange(event: Omit<ChangeEvent, "instance">): Promise<void> {
  const full: ChangeEvent = { ...event, instance: instanceId };
  const redis = redisClient();
  if (redis) {
    try {
      await redis.publish(CRUD_CHANNEL, JSON.stringify(full));
      return;
    } catch {
      // fall through to in-process delivery — a Redis hiccup must not fail a
      // write that already committed.
    }
  }
  bus.emit(CRUD_CHANNEL, full);
}

/** Subscribe to change events. Returns an unsubscribe function. */
export function subscribeChange(handler: (event: ChangeEvent) => void): () => void {
  const redis = redisClient();
  if (redis && redisConfigured()) {
    const sub = redis.duplicate();
    let closed = false;
    sub.subscribe(CRUD_CHANNEL).then(() => {
      sub.on("message", (_channel: string, message: string) => {
        try {
          handler(JSON.parse(message) as ChangeEvent);
        } catch {
          /* malformed event — skip */
        }
      });
    });
    return () => {
      if (closed) return;
      closed = true;
      try {
        sub.disconnect();
      } catch {
        /* already down */
      }
    };
  }
  const listener = (event: ChangeEvent) => handler(event);
  bus.on(CRUD_CHANNEL, listener);
  return () => bus.off(CRUD_CHANNEL, listener);
}
