import "dotenv/config";

import test, { afterEach, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { like } from "drizzle-orm";

import { db } from "../../../lib/db";
import { idempotencyKeys } from "../../../lib/db/schema";
import {
  pruneExpiredIdempotencyKeys,
  readIdempotencyKey,
  withIdempotency,
} from "../idempotency";
import { ApiError } from "../../api/http";

/**
 * The idempotency kernel helper's contract (specs/api-platform; design D7):
 * the first execution's response is stored and replayed verbatim; the same
 * key with a different payload is a conflict, never a second write; expired
 * rows are pruned.
 *
 * Run: npm run test (needs the live MySQL — same as the other fixture suites).
 */

const ENDPOINT = "POST /api/mobile/patient/sos/trigger";
const ACTOR = 987654321; // no FK on actor_id; a synthetic id is fine

/** Sweep this suite's rows (actor ids are synthetic, keyed by endpoint). */
async function cleanup() {
  await db.delete(idempotencyKeys).where(
    like(idempotencyKeys.endpoint, "POST /api/test/%")
  );
}

beforeEach(async () => {
  await cleanup();
});
afterEach(async () => {
  await cleanup();
});

test("the first execution runs fn and stores its response", async () => {
  let runs = 0;
  const first = await withIdempotency(
    { actorId: ACTOR, endpoint: "POST /api/test/one", key: "key-first-0001", body: { a: 1 } },
    async () => {
      runs++;
      return { status: 200, code: null, body: { ok: true, n: runs } };
    }
  );
  assert.equal(first.replayed, false);
  assert.equal(first.status, 200);
  assert.deepEqual(first.body, { ok: true, n: 1 });

  // Same key + same payload → replayed verbatim, fn NOT called again.
  const second = await withIdempotency(
    { actorId: ACTOR, endpoint: "POST /api/test/one", key: "key-first-0001", body: { a: 1 } },
    async () => {
      runs++;
      return { status: 500, code: null, body: { ok: false } };
    }
  );
  assert.equal(runs, 1, "fn must not run again on replay");
  assert.equal(second.replayed, true);
  assert.equal(second.status, 200, "the STORED status is replayed");
  assert.deepEqual(second.body, { ok: true, n: 1 });
});

test("a stored error response replays too (the retry got the same answer)", async () => {
  await withIdempotency(
    { actorId: ACTOR, endpoint: "POST /api/test/err", key: "key-err-00001", body: { b: 2 } },
    async () => ({ status: 409, code: "SOS_ACTIVE_EXISTS", body: { error: "active" } })
  );
  const replay = await withIdempotency(
    { actorId: ACTOR, endpoint: "POST /api/test/err", key: "key-err-00001", body: { b: 2 } },
    async () => ({ status: 200, code: null, body: { error: "should not run" } })
  );
  assert.equal(replay.status, 409);
  assert.equal(replay.code, "SOS_ACTIVE_EXISTS");
});

test("the same key with a different payload is a 409 IDEMPOTENCY_CONFLICT", async () => {
  await withIdempotency(
    { actorId: ACTOR, endpoint: "POST /api/test/conflict", key: "key-conf-0001", body: { c: 1 } },
    async () => ({ status: 200, code: null, body: { ok: true } })
  );
  await assert.rejects(
    () =>
      withIdempotency(
        { actorId: ACTOR, endpoint: "POST /api/test/conflict", key: "key-conf-0001", body: { c: 2 } },
        async () => ({ status: 200, code: null, body: { ok: true } })
      ),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      assert.equal((err as ApiError).code, "IDEMPOTENCY_CONFLICT");
      assert.equal((err as ApiError).status, 409);
      return true;
    }
  );
});

test("keys are scoped per actor and per endpoint", async () => {
  const run = (actorId: number, endpoint: string) =>
    withIdempotency(
      { actorId, endpoint, key: "key-scope-001", body: { same: true } },
      async () => ({ status: 200, code: null, body: { actorId } })
    );
  const a = await run(ACTOR, "POST /api/test/scope");
  const b = await run(ACTOR + 1, "POST /api/test/scope");
  const c = await run(ACTOR, "POST /api/test/scope2");
  assert.equal(a.replayed, false);
  assert.equal(b.replayed, false, "another actor's key is independent");
  assert.equal(c.replayed, false, "another endpoint's key is independent");
});

test("expired rows are pruned by the cron helper", async () => {
  await db.insert(idempotencyKeys).values({
    actorId: ACTOR,
    endpoint: "POST /api/test/prune",
    idempotencyKey: "key-old-000001",
    requestHash: "x".repeat(64),
    status: 200,
    expiresAt: new Date(Date.now() - 1000), // already expired
  });
  await db.insert(idempotencyKeys).values({
    actorId: ACTOR,
    endpoint: "POST /api/test/prune",
    idempotencyKey: "key-live-00001",
    requestHash: "x".repeat(64),
    status: 200,
    expiresAt: new Date(Date.now() + 3600_000), // live
  });
  const pruned = await pruneExpiredIdempotencyKeys();
  assert.ok(pruned >= 1, "at least the expired row went");
  const left = await db.select().from(idempotencyKeys).where(
    like(idempotencyKeys.endpoint, "POST /api/test/prune")
  );
  assert.deepEqual(left.map((r) => r.idempotencyKey), ["key-live-00001"]);
});

test("the header reader bounds key length and rejects garbage", () => {
  const req = (headers: Record<string, string>) =>
    new Request("https://x.test/api", { headers });
  assert.equal(readIdempotencyKey(req({ "idempotency-key": "  key-1234-5678  " })), "key-1234-5678");
  assert.equal(readIdempotencyKey(req({ "idempotency-key": "short" })), null);
  assert.equal(readIdempotencyKey(req({})), null);
  assert.equal(readIdempotencyKey(req({ "idempotency-key": "k".repeat(191) })), null);
});
