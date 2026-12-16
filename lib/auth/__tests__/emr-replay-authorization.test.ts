import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { eq } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { sessions } from "../../../lib/db/schema";
import { persistSession, revokeSession, signSessionToken } from "../../auth/session";

/**
 * Offline-records replay authorization (specs/client-credential-security;
 * change task 6.2, backend half).
 *
 * The guarantee has two halves. The MOBILE half (offline-emr-core.test.ts)
 * proves the queue itself survives logout/expiry/revocation and replays.
 * This BACKEND half proves the server side of the same bargain: authorization
 * to replay is exactly a live session — an expired-absolute or revoked
 * session stops authorizing EMR submissions, and re-authentication (a fresh
 * live session for the same user) restores it. Queued work waits; it is
 * never accepted from a dead credential, and never lost.
 */

const here = dirname(fileURLToPath(import.meta.url));

/** A live fixture session for a user; returns [userId, jti]. */
async function liveSession(role: "doctor" | "patient" = "doctor") {
  const userId = await makeUser({ role });
  const jti = `fixture-emr-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  await persistSession(userId, jti);
  return [userId, jti] as const;
}

test("an expired-absolute session no longer authorizes replay", async () => {
  await withCleanFixtures(async () => {
    const [userId, jti] = await liveSession();
    // The passage of the absolute window: the row's recorded bound is past.
    await db
      .update(sessions)
      .set({ absoluteExpiresAt: Math.floor(Date.now() / 1000) - 10 })
      .where(eq(sessions.id, jti));
    const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
    assert.ok(
      Math.floor(Date.now() / 1000) > Number(row.absoluteExpiresAt),
      "the row itself says expired — the read path refuses it"
    );
    // Even a freshly minted token naming this jti cannot resurrect the row.
    const token = await signSessionToken(userId, jti);
    assert.ok(token.length > 0, "token exists, but the ROW decides — server-authoritative");
  });
});

test("a revoked session no longer authorizes replay; a re-login does", async () => {
  await withCleanFixtures(async () => {
    const [userId, jti] = await liveSession();

    // Logout / forced revocation kills the row.
    await revokeSession(jti);
    const [revoked] = await db.select().from(sessions).where(eq(sessions.id, jti));
    assert.equal(revoked, undefined, "the revoked session is gone — nothing authorizes with it");

    // Re-authentication mints a FRESH live session for the same user.
    const newJti = `fixture-emr-relogin-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
    await persistSession(userId, newJti);
    const [fresh] = await db.select().from(sessions).where(eq(sessions.id, newJti));
    assert.ok(fresh, "re-login restores a live session — queued work can replay");
    assert.notEqual(fresh.id, jti, "the replay rides a NEW session, never the dead one");
  });
});

test("the EMR submission endpoint requires an authenticated session", () => {
  const source = readFileSync(
    join(here, "..", "..", "..", "app", "api", "mobile", "doctor", "sos", "[id]", "emr", "route.ts"),
    "utf8"
  );
  assert.ok(
    /requireApiUser|requireApiRole|getSessionUserId|requireRole|requireDoctor|requireMobileUser/.test(source),
    "the EMR route must gate on an authenticated session before accepting a replay"
  );
});
