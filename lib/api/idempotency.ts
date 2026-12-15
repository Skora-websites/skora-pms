import "server-only";

import { createHash } from "node:crypto";
import { and, eq, lt, sql } from "drizzle-orm";

import { db } from "@/lib/db";
import { idempotencyKeys } from "@/lib/db/schema";
import { isDupKey } from "@/lib/db/dup";
import { logger } from "@/lib/security/logger";
import { ApiError } from "./http";

/**
 * Idempotency for sensitive writes (design D7, specs/api-platform).
 *
 * A client sends `Idempotency-Key` on SOS trigger, appointment create,
 * billing create and package order. The FIRST execution's response is stored
 * under UNIQUE(actor_id, endpoint, idempotency_key); a retry with the same
 * key + payload replays that stored response (marked `IDEMPOTENCY_REPLAYED`)
 * instead of writing again; the same key with a DIFFERENT payload is a 409
 * `IDEMPOTENCY_CONFLICT` — never a silent second write.
 *
 * The race is closed at the database: two concurrent first-executions insert
 * the same unique key and the loser (duplicate-key error) re-reads the
 * winner's row and replays it. Rows expire after 24h (cron prune).
 */

export const IDEMPOTENCY_HEADER = "Idempotency-Key";
/** How long a stored response answers replays. */
const RETENTION_HOURS = 24;

const log = logger.error;

/** SHA-256 of the request body — the payload-mismatch detector. */
function requestHash(body: unknown): string {
  return createHash("sha256").update(JSON.stringify(body ?? null)).digest("hex");
}

export function readIdempotencyKey(request: Request): string | null {
  const key = request.headers.get("idempotency-key");
  if (!key) return null;
  const trimmed = key.trim();
  // Bound the key: big enough for a UUID, small enough for the unique index.
  return trimmed.length >= 8 && trimmed.length <= 190 ? trimmed : null;
}

type StoredResponse = {
  status: number;
  code: string | null;
  body: unknown;
};

/**
 * Run `fn` at most once per (actor, endpoint, key).
 *
 * `fn` returns the response to store: `{ status, code, body }`. On replay the
 * stored response comes back with `replayed: true` so the route can add the
 * `IDEMPOTENCY_REPLAYED` marker header. `fn` MUST be idempotent-safe to run
 * inside the caller's transaction semantics — the helper only prevents
 * double execution, it does not wrap transactions.
 */
export async function withIdempotency<T>(
  opts: { actorId: number; endpoint: string; key: string; body: unknown },
  fn: () => Promise<{ status: number; code: string | null; body: T }>
): Promise<{ status: number; code: string | null; body: T; replayed: boolean }> {
  const hash = requestHash(opts.body);
  const expiresAt = new Date(Date.now() + RETENTION_HOURS * 3600_000);

  try {
    const [inserted] = await db
      .insert(idempotencyKeys)
      .values({
        actorId: opts.actorId,
        endpoint: opts.endpoint,
        idempotencyKey: opts.key,
        requestHash: hash,
        status: 0, // in-flight; updated when fn completes
        responseBody: null,
        expiresAt,
      })
      .$returningId();
    const rowId = Number(inserted.id);

    let result: { status: number; code: string | null; body: T };
    try {
      result = await fn();
    } catch (fnErr) {
      // The operation did not complete — free the in-flight row so a client
      // retry with the same key re-executes instead of hitting a permanent
      // "already in progress" conflict.
      await db.delete(idempotencyKeys).where(eq(idempotencyKeys.id, rowId));
      throw fnErr;
    }
    await db
      .update(idempotencyKeys)
      .set({
        status: result.status,
        responseCode: result.code,
        responseBody: result.body as never,
      })
      .where(eq(idempotencyKeys.id, rowId));
    return { ...result, replayed: false };
  } catch (err) {
    if (!isDupKey(err)) throw err;
    // Someone else holds this key: same payload → replay their stored
    // response; different payload → conflict.
    const [existing] = await db
      .select()
      .from(idempotencyKeys)
      .where(
        and(
          eq(idempotencyKeys.actorId, opts.actorId),
          eq(idempotencyKeys.endpoint, opts.endpoint),
          eq(idempotencyKeys.idempotencyKey, opts.key)
        )
      )
      .limit(1);
    if (!existing) {
      // The winner's row vanished (pruned mid-flight) — safe to run fresh.
      return { ...(await fn()), replayed: false };
    }
    if (existing.requestHash !== hash) {
      log("lib/api/idempotency", "idempotency key reused with a different payload", {
        endpoint: opts.endpoint,
        actorId: opts.actorId,
      });
      throw new ApiError("IDEMPOTENCY_CONFLICT", "This idempotency key was already used with a different request.", 409);
    }
    if (existing.status === 0) {
      // The first execution is still in flight (or crashed mid-write and the
      // row was left in-flight until expiry). Refuse rather than double-write.
      throw new ApiError(
        "IDEMPOTENCY_CONFLICT",
        "An identical request is already in progress.",
        409
      );
    }
    return {
      status: existing.status,
      code: existing.responseCode,
      body: existing.responseBody as T,
      replayed: true,
    };
  }
}

/** Cron prune: delete expired rows (wired next to the expiry sweep). */
export async function pruneExpiredIdempotencyKeys(): Promise<number> {
  const result = await db
    .delete(idempotencyKeys)
    .where(lt(idempotencyKeys.expiresAt, sql`NOW(3)`));
  return Number(result[0]?.affectedRows ?? 0);
}
