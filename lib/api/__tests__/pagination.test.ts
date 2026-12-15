import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { cursorMeta, decodeCursor, encodeCursor } from "../pagination";

/**
 * The cursor helper's contract (specs/api-platform — pagination): opaque
 * keyset cursors, end-of-stream as `nextCursor: null`, and — the property
 * offset pagination cannot offer — appended rows never shift, duplicate or
 * skip a page.
 */

test("a cursor round-trips opaquely and pins the row, not the position", () => {
  const decoded = decodeCursor(encodeCursor({ id: 4242 }));
  assert.deepEqual(decoded, { id: 4242 });
  // Opaque: the wire string carries no readable row position.
  assert.ok(!encodeCursor({ id: 4242 }).includes("4242"));
});

test("an absent cursor decodes to null (first page)", () => {
  assert.equal(decodeCursor(null), null);
  assert.equal(decodeCursor(undefined), null);
  assert.equal(decodeCursor(""), null);
});

test("garbage and forged cursors are refused, never silently page one", () => {
  assert.throws(() => decodeCursor("not-a-cursor"));
  assert.throws(() => decodeCursor(Buffer.from(JSON.stringify({ id: 5 })).toString("base64url"))),
    "an unversioned key must not decode";
  assert.throws(() => decodeCursor(encodeCursor({ id: 0 })));
  assert.throws(() => decodeCursor(encodeCursor({ id: -3 })));
});

test("meta reports hasMore and the next cursor only when a page continues", () => {
  // Asked for 51 rows (limit 50 + 1) → one more page exists, cursor pins row 50.
  const more = cursorMeta(51, 50, { id: 777 });
  assert.deepEqual(more, { hasMore: true, nextCursor: encodeCursor({ id: 777 }) });
  // Exactly 50 fetched → end of stream.
  const end = cursorMeta(50, 50, { id: 776 });
  assert.deepEqual(end, { hasMore: false, nextCursor: null });
  // Fewer than the limit → end of stream.
  const short = cursorMeta(3, 50, { id: 3 });
  assert.deepEqual(short, { hasMore: false, nextCursor: null });
});

test("appended rows do not shift a keyset page (the offset failure mode)", () => {
  // A 12-row stream, page size 5, walked by keyset. Halfway through, 3 new
  // rows are appended (as a live stream does) — the walker must still see
  // every original row exactly once, in order.
  let rows = Array.from({ length: 12 }, (_, i) => ({ id: 100 - i })); // newest-first
  const pageSize = 5;
  const seen: number[] = [];
  let cursor: string | null = null;
  let pages = 0;

  for (;;) {
    const key = cursor ? (decodeCursor(cursor) as { id: number }).id : null;
    // The keyset where-clause: id < cursor, id DESC, limit+1.
    const filtered = key === null ? rows : rows.filter((r) => r.id < key);
    const fetched = filtered.slice(0, pageSize + 1);
    const meta = cursorMeta(fetched.length, pageSize, fetched[pageSize - 1]);
    for (const r of fetched.slice(0, pageSize)) seen.push(r.id);
    cursor = meta.nextCursor;
    pages++;
    if (pages === 2) {
      // Three new rows arrive mid-walk (ids newer than everything seen).
      rows = [{ id: 200 }, { id: 199 }, { id: 198 }, ...rows];
    }
    if (!meta.hasMore) break;
    assert.ok(pages < 10, "the walk must terminate");
  }

  // Every original row exactly once, newest→oldest; the appended rows sit
  // ahead of the walk and are simply not part of this client's history read.
  assert.deepEqual(seen, [100, 99, 98, 97, 96, 95, 94, 93, 92, 91, 90, 89]);
});
