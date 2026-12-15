import "server-only";

import { z } from "zod";
import type { CursorMeta } from "@skoracare/api-contracts";

import { ApiError } from "./http";
import { parseQuery } from "./validate";

/**
 * Keyset cursor pagination for the unbounded streams (design D8,
 * specs/api-platform): chat history, notifications, audit logs, SOS history
 * and support-ticket threads.
 *
 * Why keyset and not offsets: a cursor names a ROW (the last one the client
 * already has), so rows appended or deleted between pages never shift,
 * duplicate or skip — an offset page would. A cursor is also bounded: the
 * database seek stops at the cursor instead of scanning `offset` rows.
 *
 * Wire shape: the cursor travels opaquely in `?cursor=` (base64url JSON of
 * the key), and the response carries `meta: { nextCursor, hasMore }` under
 * the established `{ data }` envelope. `nextCursor: null` means end of
 * stream. A structurally-invalid cursor is a VALIDATION_FAILED 400 — it can
 * never widen into an unbounded query.
 */

/** The key a stream pages on. Streams sort newest-first (id DESC). */
export type CursorKey = { id: number };

const PREFIX = "cur1"; // versioned so a future key shape can't decode as this one

/** Encode a row key into the opaque cursor string. */
export function encodeCursor(key: CursorKey): string {
  return Buffer.from(JSON.stringify({ [PREFIX]: key }), "utf8").toString("base64url");
}

/**
 * Decode an opaque cursor. Returns `null` for an absent cursor (first page).
 * Throws `Invalid cursor.` (caller maps to 400) for garbage — never silently
 * treated as page one, so a corrupted cursor cannot reset a client's stream.
 */
export function decodeCursor(cursor: string | null | undefined): CursorKey | null {
  if (cursor === null || cursor === undefined || cursor === "") return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as
      | { [PREFIX]?: CursorKey }
      | null;
    const key = parsed?.[PREFIX];
    if (
      key &&
      typeof key === "object" &&
      Number.isInteger(key.id) &&
      key.id > 0
    ) {
      return { id: key.id };
    }
  } catch {
    // fall through to the invalid-cursor throw
  }
  throw new Error("Invalid cursor.");
}

/** Build the `meta` block from a fetch that asked for `limit + 1` rows. */
export function cursorMeta(
  rowsFetched: number,
  limit: number,
  lastKeptRow: { id: number } | undefined
): CursorMeta {
  const hasMore = rowsFetched > limit;
  return {
    hasMore,
    nextCursor: hasMore && lastKeptRow ? encodeCursor({ id: lastKeptRow.id }) : null,
  };
}

/** The one query param every cursor stream accepts. */
export const cursorQuerySchema = z.object({ cursor: z.string().optional() });

/**
 * Read `?cursor=` from a request: a key, or null for the first page.
 * A garbage cursor is a uniform 400 — never a silent reset to page one and
 * never an unbounded query.
 */
export function parseCursorQuery(request: Request): CursorKey | null {
  const { cursor } = parseQuery(request, cursorQuerySchema);
  try {
    return decodeCursor(cursor);
  } catch {
    throw new ApiError("VALIDATION_FAILED", "Invalid cursor.", 400);
  }
}
