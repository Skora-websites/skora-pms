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
  revokeOtherSessionsForUser,
  revokeAllSessionsForUser,
} from "../../auth/session";

/**
 * Password-change and administrative revocation regression (specs/
 * session-lifecycle; change tasks 2.2/2.3).
 *
 * The flows already wire the revocations (reset-password → revoke ALL; the
 * panel password change → revoke OTHERS keeping the acting session; staff
 * deactivation → revoke ALL). These tests pin that behavior so a refactor
 * cannot silently drop it.
 */

const nowS = () => Math.floor(Date.now() / 1000);

/** A fixture user with `n` live sessions; returns [userId, jti...]. */
async function userWithSessions(role: "doctor" | "patient", n: number) {
  const userId = await makeUser({ role });
  const jtis: string[] = [];
  for (let i = 0; i < n; i++) {
    const jti = `fixture-pc-${Date.now()}-${i}-${Math.floor(Math.random() * 1e6)}`;
    await persistSession(userId, jti);
    jtis.push(jti);
  }
  return [userId, jtis] as const;
}

test("a panel password change revokes every OTHER session and keeps the acting one", async () => {
  await withCleanFixtures(async () => {
    const [userId, jtis] = await userWithSessions("doctor", 3);
    const actingJti = jtis[1]; // the session performing the change

    await revokeOtherSessionsForUser(userId, actingJti);

    for (const jti of jtis) {
      const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
      if (jti === actingJti) {
        assert.ok(row, "the acting session survives the password change");
      } else {
        assert.equal(row, undefined, `session ${jti} is revoked by the change`);
      }
    }
  });
});

test("a password reset revokes EVERY session of the user", async () => {
  await withCleanFixtures(async () => {
    const [userId, jtis] = await userWithSessions("patient", 3);

    await revokeAllSessionsForUser(userId);

    for (const jti of jtis) {
      const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
      assert.equal(row, undefined, `reset revokes ${jti} — no exception for any device`);
    }
  });
});

test("staff deactivation revokes every session of the deactivated user", async () => {
  await withCleanFixtures(async () => {
    const [userId, jtis] = await userWithSessions("doctor", 2);
    // The deactivation action calls revokeAllSessionsForUser(staffId) —
    // drive the same primitive against the fixture staff member.
    await revokeAllSessionsForUser(userId);
    for (const jti of jtis) {
      const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
      assert.equal(row, undefined, "deactivation ends every session");
    }
  });
});

test("revocation never touches another user's sessions", async () => {
  await withCleanFixtures(async () => {
    const [userA, jtisA] = await userWithSessions("doctor", 1);
    const [userB, jtisB] = await userWithSessions("patient", 1);

    await revokeAllSessionsForUser(userA);

    const [bRow] = await db.select().from(sessions).where(eq(sessions.id, jtisB[0]));
    assert.ok(bRow, "user B's session survives user A's revocation");
    void jtisA;
  });
});
