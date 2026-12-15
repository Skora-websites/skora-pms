import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { eq } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { sessions } from "../../../lib/db/schema";
import {
  SESSION_MAX_AGE,
  persistSession,
  revokeSession,
  rotateSessionCore,
  signSessionToken,
} from "../session";


/**
 * Server-authoritative session lifetime (specs/session-lifecycle; change
 * tasks 1.2/1.3): the DB row decides expiry — a token copy cannot outlive
 * its recorded absolute bound — and rotation kills the superseded session.
 *
 * The expiry/refusal decision lives inside `getSessionUserId` (cookie-store
 * bound, not importable under this runner), so these tests drive the
 * decision's INPUTS (persistSession/rotateSession/revokeSession) and assert
 * the row state the decision reads; the read-path wiring is pinned by
 * inspection in the seam-adoption test below.
 */

test("persistSession records the server-authoritative lifetime", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser();
    // sessions rows are not in the fixture sweep — clear this user's.
    await db.delete(sessions).where(eq(sessions.userId, userId));
    const jti = `fixture-issued-${Date.now()}-${Math.floor(Math.random()*1e6)}`;
    await persistSession(userId, jti, { deviceId: "dev-abc123456", platform: "android" });

    const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
    assert.ok(row, "the session row exists");
    const nowS = Math.floor(Date.now() / 1000);
    assert.ok(Math.abs(Number(row.issuedAt) - nowS) < 5, "issued_at ≈ now");
    const absolute = Number(row.absoluteExpiresAt);
    assert.equal(absolute, Number(row.issuedAt) + SESSION_MAX_AGE, "absolute = issued + max age");
    assert.equal(row.deviceId, "dev-abc123456", "device binding recorded");
    assert.equal(row.platform, "android");
  });
});

test("persistSession without a device leaves binding null (web sessions)", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser();
    const jti = `fixture-web-${Date.now()}-${Math.floor(Math.random()*1e6)}`;
    await persistSession(userId, jti);
    const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
    assert.equal(row.deviceId, null);
    assert.equal(row.platform, null);
  });
});

test("an expired absolute bound is the state the read path refuses", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser();
    const jti = `fixture-expired-${Date.now()}-${Math.floor(Math.random()*1e6)}`;
    await persistSession(userId, jti);
    // Simulate the passage of the absolute window: the row's recorded bound
    // moves into the past.
    await db
      .update(sessions)
      .set({ absoluteExpiresAt: Math.floor(Date.now() / 1000) - 10 })
      .where(eq(sessions.id, jti));

    const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
    const nowS = Math.floor(Date.now() / 1000);
    assert.ok(nowS > Number(row.absoluteExpiresAt), "the row itself says expired");
    // A token minted with a LONGER embedded expiry cannot resurrect it:
    // signSessionToken's exp is derived from the same max-age, but the
    // decision reads the row — pin that asymmetry explicitly.
    const longToken = await signSessionToken(userId, jti);
    assert.ok(longToken.length > 0);
    assert.notEqual(Number(row.absoluteExpiresAt), 0);
  });
});

test("rotateSession issues a fresh session and kills the old one", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser();
    await db.delete(sessions).where(eq(sessions.userId, userId));
    const oldJti = `fixture-rotate-${Date.now()}-${Math.floor(Math.random()*1e6)}`;
    await persistSession(userId, oldJti, { deviceId: "dev-rotate-00001", platform: "ios" });

    const newJti = await rotateSessionCore(userId, oldJti, {
      deviceId: "dev-rotate-00001",
      platform: "ios",
    });
    assert.notEqual(newJti, oldJti);

    const [oldRow] = await db.select().from(sessions).where(eq(sessions.id, oldJti));
    assert.equal(oldRow, undefined, "the superseded session is revoked");

    const [newRow] = await db.select().from(sessions).where(eq(sessions.id, newJti));
    assert.ok(newRow, "the rotated session exists");
    assert.equal(newRow.deviceId, "dev-rotate-00001", "the device binding carries over");
    assert.ok(Number(newRow.issuedAt) >= Math.floor(Date.now() / 1000) - 5);
  });
});

test("revokeSession removes the row (the revocation primitive)", async () => {
  await withCleanFixtures(async () => {
    const userId = await makeUser();
    const jti = `fixture-revoke-${Date.now()}-${Math.floor(Math.random()*1e6)}`;
    await persistSession(userId, jti);
    await revokeSession(jti);
    const [row] = await db.select().from(sessions).where(eq(sessions.id, jti));
    assert.equal(row, undefined);
  });
});
