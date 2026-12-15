import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { eq } from "drizzle-orm";
import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { sessions } from "../../../lib/db/schema";
import {
  persistSession,
  revokeAllSessionsForUser,
  revokeOtherSessionsForUser,
  revokeSession,
  sessionRowDecision,
} from "../../auth/session";
import { SESSION_IDLE_TIMEOUT_S, SESSION_MAX_AGE_S } from "../../config";

/**
 * Authentication regression pack (specs/session-lifecycle; change task 7.1)
 * — the read-path decisions, at the row level (pure) and in the database:
 * absolute expiry, idle expiry, revocation primitives per trigger, and the
 * lifetime bounds the write path records.
 */

const nowS = () => Math.floor(Date.now() / 1000);

test("the row decision refuses an expired-absolute row and a past-idle row", () => {
  const t = nowS();
  // Absolute expiry refuses even with fresh activity.
  assert.deepEqual(
    sessionRowDecision({ absoluteExpiresAt: t - 10, lastActivity: t }, t),
    { valid: false, expiredAbsolute: true, expiredIdle: false }
  );
  // Idle expiry refuses even with a future absolute bound.
  assert.deepEqual(
    sessionRowDecision(
      { absoluteExpiresAt: t + SESSION_MAX_AGE_S, lastActivity: t - SESSION_IDLE_TIMEOUT_S - 10 },
      t
    ),
    { valid: false, expiredAbsolute: false, expiredIdle: true }
  );
  // A healthy row (recent activity, absolute bound ahead) stays valid.
  assert.deepEqual(
    sessionRowDecision({ absoluteExpiresAt: t + 1000, lastActivity: t - 60 }, t),
    { valid: true, expiredAbsolute: false, expiredIdle: false }
  );
  // A null absolute bound (pre-0061 write path) defers to the JWT exp.
  assert.deepEqual(
    sessionRowDecision({ absoluteExpiresAt: null, lastActivity: t - 60 }, t),
    { valid: true, expiredAbsolute: false, expiredIdle: false }
  );
});

test("persistSession records lifetimes that survive the whole window", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser();
    const jti = `fixture-regression-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    await persistSession(userId, jti);
    const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
    assert.equal(Number(row.issuedAt), nowS(), "issued_at is server time");
    assert.equal(
      Number(row.absoluteExpiresAt),
      nowS() + SESSION_MAX_AGE_S,
      "the absolute bound is the full session max-age"
    );
  });
});

test("every revocation trigger removes exactly its scope", async () => {
  await withCleanFixtures(async () => {
    const userA = await makeUser({ role: "doctor" });
    const mk = async (tag: string) => {
      const jti = `fixture-reg-${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
      await persistSession(userA, jti);
      return jti;
    };
    const self = await mk("self");
    const other1 = await mk("o1");
    const other2 = await mk("o2");

    // Password change (panel flow): every OTHER session dies, acting survives.
    await revokeOtherSessionsForUser(userA, self);
    assert.ok((await db.select().from(sessions).where(eq(sessions.id, self)))[0], "acting session survives");
    assert.equal((await db.select().from(sessions).where(eq(sessions.id, other1)))[0], undefined);
    assert.equal((await db.select().from(sessions).where(eq(sessions.id, other2)))[0], undefined);

    // Admin deactivation / password reset: EVERYTHING dies.
    const reset1 = await mk("r1");
    const reset2 = await mk("r2");
    await revokeAllSessionsForUser(userA);
    assert.equal((await db.select().from(sessions).where(eq(sessions.id, reset1)))[0], undefined);
    assert.equal((await db.select().from(sessions).where(eq(sessions.id, reset2)))[0], undefined);

    // Single-session revocation (self-service device revoke).
    const single = await mk("s1");
    await revokeSession(single);
    assert.equal((await db.select().from(sessions).where(eq(sessions.id, single)))[0], undefined);
  });
});

test("another user's revocation never crosses accounts", async () => {
  await withCleanFixtures(async () => {
    const userA = await makeUser({ role: "doctor" });
    const userB = await makeUser({ role: "patient" });
    const jtiA = `fixture-reg-a-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    const jtiB = `fixture-reg-b-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    await persistSession(userA, jtiA);
    await persistSession(userB, jtiB);

    await revokeAllSessionsForUser(userA);

    assert.ok((await db.select().from(sessions).where(eq(sessions.id, jtiB)))[0], "B's session survives A's wipe");
  });
});
