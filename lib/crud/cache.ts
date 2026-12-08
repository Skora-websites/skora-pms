import "server-only";

import { redisClient, redisConfigured } from "@/lib/redis";

/**
 * Read-through cache + instant invalidation for the generic CRUD layer.
 *
 * Strategy:
 *  - Reads cache under `crud:{entity}:row:{id}` (single) and
 *    `crud:{entity}:list:{epoch}:{queryHash}` (lists).
 *  - EVERY write on an entity increments `crud:{entity}:epoch`. List keys
 *    embed the epoch, so an increment invalidates every cached list for that
 *    entity at once — no key tracking needed.
 *  - Row keys are deleted explicitly on update/delete of that id.
 *  - Across instances the epoch lives in Redis, so an invalidation on the web
 *    node is visible to a second node immediately. Without REDIS_URL we cache
 *    nothing (single-instance is a supported configuration; MySQL is fast
 *    enough and the cache is an optimization, not a correctness crutch).
 *
 * TTL is short (60s) on purpose: it only absorbs read bursts (dashboards,
 * mobile list pulls), never serves stale data after a write because writes
 * bump the epoch before responding.
 */

const TTL_S = 60;

function epochKey(entity: string) {
  return `crud:${entity}:epoch`;
}

async function epoch(entity: string): Promise<string> {
  const redis = redisClient();
  if (!redis) return "0";
  try {
    return (await redis.get(epochKey(entity))) ?? "0";
  } catch {
    return "0"; // fail open: cache miss, never a failed request
  }
}

export async function cacheGetRow<T>(entity: string, id: number): Promise<T | null> {
  const redis = redisClient();
  if (!redis) return null;
  try {
    const raw = await redis.get(`crud:${entity}:row:${id}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSetRow(entity: string, id: number, value: unknown): Promise<void> {
  const redis = redisClient();
  if (!redis) return;
  try {
    await redis.set(`crud:${entity}:row:${id}`, JSON.stringify(value), "EX", TTL_S);
  } catch {
    /* fail open */
  }
}

export async function cacheGetList<T>(entity: string, queryHash: string): Promise<T | null> {
  const redis = redisClient();
  if (!redis) return null;
  try {
    const raw = await redis.get(`crud:${entity}:list:${await epoch(entity)}:${queryHash}`);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export async function cacheSetList(entity: string, queryHash: string, value: unknown): Promise<void> {
  const redis = redisClient();
  if (!redis) return;
  try {
    await redis.set(
      `crud:${entity}:list:${await epoch(entity)}:${queryHash}`,
      JSON.stringify(value),
      "EX",
      TTL_S
    );
  } catch {
    /* fail open */
  }
}

/** Called on every successful create/update/delete BEFORE the response is sent. */
export async function invalidateEntity(entity: string, id?: number): Promise<void> {
  if (!redisConfigured()) return;
  const redis = redisClient();
  if (!redis) return;
  try {
    await redis.incr(epochKey(entity));
    if (id !== undefined) await redis.del(`crud:${entity}:row:${id}`);
  } catch {
    /* fail open: worst case a 60s-old cached read */
  }
}
