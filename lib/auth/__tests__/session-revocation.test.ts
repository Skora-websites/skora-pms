import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { and, eq } from "drizzle-orm";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { sessions } from "../../../lib/db/schema";

/**
 * Remote session revocation (specs/session-lifecycle — remote session
 * revocation; change task 2.1).
 *
 * Route modules cannot be imported under this runner (next/server —
 * app/api/__tests__/shule-doctors.test.ts), so these tests pin the two
 * properties the route's behavior reduces to:
 *   1. the revocation DELETE is scoped by (session id, user id) — another
 *      user's session id is indistinguishable from a nonexistent one, so the
 *      id space is not a revocation oracle; and
 *   2. the list reads exactly the caller's own rows.
 * The user-scoping itself is asserted in the route source (below) so a
 * regression to an unscoped delete fails before it ships.
 */

const here = dirname(fileURLToPath(import.meta.url));

test("the revoke route deletes strictly within the caller's own sessions", () => {
  const source = readFileSync(
    join(here, "..", "..", "..", "app", "api", "mobile", "session", "sessions", "[jti]", "route.ts"),
    "utf8"
  );
  assert.ok(
    source.includes("and(eq(sessions.id, jti), eq(sessions.userId, user.id))"),
    "the DELETE must be scoped by BOTH the session id and the authenticated user"
  );
  assert.ok(
    source.includes('throw new ApiError("NOT_FOUND"'),
    "a foreign or unknown session id answers 404 (no oracle)"
  );
});

test("the list route reads only the caller's own rows and marks the current one", () => {
  const source = readFileSync(
    join(here, "..", "..", "..", "app", "api", "mobile", "session", "sessions", "route.ts"),
    "utf8"
  );
  assert.ok(
    source.includes("eq(sessions.userId, user.id)"),
    "the list must filter on the authenticated user"
  );
  assert.ok(
    source.includes("getCurrentJti"),
    "the current session must be marked so the UI can label it"
  );
});

test("the (id, user) scoped delete never crosses accounts", async () => {
  await withCleanFixtures(async () => {
    const userA = await makeUser({ role: "doctor" });
    const userB = await makeUser({ role: "patient" });
    const sessA = `fixture-sess-a-${Date.now()}-a`;
    const sessB = `fixture-sess-b-${Date.now()}-b`;
    await db.insert(sessions).values({
      id: sessA,
      userId: userA,
      payload: "{}",
      lastActivity: Math.floor(Date.now() / 1000),
      issuedAt: Math.floor(Date.now() / 1000),
      absoluteExpiresAt: Math.floor(Date.now() / 1000) + 1000,
    });
    await db.insert(sessions).values({
      id: sessB,
      userId: userB,
      payload: "{}",
      lastActivity: Math.floor(Date.now() / 1000),
      issuedAt: Math.floor(Date.now() / 1000),
      absoluteExpiresAt: Math.floor(Date.now() / 1000) + 1000,
    });

    // A (the authenticated caller) attempts to revoke B's session id.
    const deleted = await db
      .delete(sessions)
      .where(and(eq(sessions.id, sessB), eq(sessions.userId, userA)));
    assert.equal(Number(deleted[0]?.affectedRows ?? 0), 0, "B's row is untouched");

    // A revokes their own — exactly one row goes.
    const own = await db
      .delete(sessions)
      .where(and(eq(sessions.id, sessA), eq(sessions.userId, userA)));
    assert.equal(Number(own[0]?.affectedRows ?? 0), 1);

    const [bRow] = await db.select().from(sessions).where(eq(sessions.id, sessB));
    assert.ok(bRow, "B's session still exists");
  });
});
