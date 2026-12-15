import "dotenv/config";

import nodeModule from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { setFixtureDoctor } from "../../../tests/helpers/doctor-session-stub";
import { db } from "../../../lib/db";
import { sosCases, sosOffers, sosRequests } from "../../../lib/db/schema";
import { sql } from "drizzle-orm";

/**
 * The transaction-safe SOS claim (specs/db-integrity — transaction-safe write
 * operations; change task 7.1).
 *
 * acceptSos writes FOUR rows across two tables (request claim, winner offer,
 * losing offers, case row). Wrapped in one transaction, a failure anywhere
 * leaves zero rows — the "claimed request with no case" state a patient
 * tracker can never recover from cannot be created. The claim keeps its
 * atomic conditional-update semantics, so a second accepter still loses.
 *
 * Failure injection is a real database refusal: a test-scoped BEFORE INSERT
 * trigger on `sos_cases` SIGNALs on a marker complaint, so the case insert —
 * the last write of the transaction — is refused by the DATABASE itself and
 * the claim rolls back with it. The trigger needs the TRIGGER privilege;
 * without it the injection test skips honestly instead of pretending.
 *
 * Run: npm run test (needs the live MySQL — same as the other fixture suites).
 */

const SPECIFIER_STUBS: Record<string, string> = {
  "next/navigation": "../../../tests/helpers/next-stubs.ts",
  "next/cache": "../../../tests/helpers/next-stubs.ts",
  "next/headers": "../../../tests/helpers/next-stubs.ts",
  "@/lib/auth/user": "../../../tests/helpers/doctor-session-stub.ts",
};

const STUB_URLS = Object.values(SPECIFIER_STUBS).map(
  (relative) => new URL(relative, import.meta.url).href
);

type ResolveHook = (
  specifier: string,
  context: unknown,
  nextResolve: (specifier: string, context: unknown) => { url: string }
) => { url: string };

type ModuleWithHooks = { registerHooks: (hooks: { resolve: ResolveHook }) => void };
const moduleWithHooks = nodeModule as unknown as ModuleWithHooks;
moduleWithHooks.registerHooks({
  resolve(specifier, context, nextResolve) {
    const stubIndex = Object.keys(SPECIFIER_STUBS).indexOf(specifier);
    if (stubIndex !== -1) return { url: STUB_URLS[stubIndex], shortCircuit: true };
    return { url: nextResolve(specifier, context).url, shortCircuit: true };
  },
});

type DispatchActions = typeof import("../actions");
let cachedActions: DispatchActions | undefined;
async function dispatch(): Promise<DispatchActions> {
  // Dynamic import: a static import is hoisted above registerHooks.
  cachedActions ??= (await import("../actions")) as DispatchActions;
  return cachedActions!;
}

/** Fixture state for one SOS request. */
async function makeSosFixture(): Promise<{
  doctorId: number;
  otherDoctorId: number;
  patientId: number;
  requestId: number;
}> {
  const doctorId = await makeUser({ role: "doctor" });
  const otherDoctorId = await makeUser({ role: "doctor" });
  const patientId = await makeUser({ role: "patient" });
  const [req] = await db
    .insert(sosRequests)
    .values({
      patientId,
      status: "pending",
      latitude: "12.9716000",
      longitude: "77.5946000",
    })
    .$returningId();
  const requestId = Number(req.id);
  await db.insert(sosOffers).values({ sosRequestId: requestId, doctorId, status: "broadcast" });
  await db.insert(sosOffers).values({
    sosRequestId: requestId,
    doctorId: otherDoctorId,
    status: "broadcast",
  });
  return { doctorId, otherDoctorId, patientId, requestId };
}

/** Point the stubbed session reader at the fixture doctor (globalThis-carried
 * — see tests/helpers/doctor-session-stub.ts). */
function actAsDoctor(doctorId: number) {
  setFixtureDoctor({
    id: doctorId,
    name: "Fixture Doctor",
    email: `${doctorId}@fixture.test`,
    role: "doctor",
  });
}

test("a winning accept writes claim + offers + case in one commit", async () => {
  await withCleanFixtures(async () => {
    const fx = await makeSosFixture();
    actAsDoctor(fx.doctorId);
    const result = await (await dispatch()).acceptSos(fx.requestId);
      assert.equal(result.error, null);
      assert.ok(result.otp, "the arrival code is issued once, at accept");

      const [req] = await db.select().from(sosRequests).where(eq(sosRequests.id, fx.requestId));
      assert.equal(req.status, "accepted");
      assert.equal(Number(req.acceptedBy), fx.doctorId);

      const [caseRow] = await db
        .select()
        .from(sosCases)
        .where(eq(sosCases.sosRequestId, fx.requestId));
      assert.ok(caseRow, "the case row exists");
      assert.ok(caseRow.patientOtpEncrypted, "the encrypted arrival code is stored");
      assert.equal(caseRow.status, "open");

      const offers = await db
        .select()
        .from(sosOffers)
        .where(eq(sosOffers.sosRequestId, fx.requestId));
      const winner = offers.find((o) => Number(o.doctorId) === fx.doctorId);
      const loser = offers.find((o) => Number(o.doctorId) === fx.otherDoctorId);
      assert.equal(winner?.status, "accepted");
      assert.equal(loser?.status, "declined");
  });
});

test("a second accepter loses the atomic claim and writes nothing", async () => {
  await withCleanFixtures(async () => {
    const fx = await makeSosFixture();
    actAsDoctor(fx.doctorId);
    const first = await (await dispatch()).acceptSos(fx.requestId);
    assert.equal(first.error, null);

    // The rival doctor now tries to accept the same request. In a real race
    // the rival's offer is still 'broadcast' when they claim (the winner's
    // flip has not landed for them yet) — restore that snapshot so the test
    // exercises the CLAIM guard itself, not the earlier offer-status check.
    await db
      .update(sosOffers)
      .set({ status: "broadcast" })
      .where(and(eq(sosOffers.sosRequestId, fx.requestId), eq(sosOffers.doctorId, fx.otherDoctorId)));
    actAsDoctor(fx.otherDoctorId);
    const second = await (await dispatch()).acceptSos(fx.requestId);
    assert.match(second.error ?? "", /another doctor accepted/i);

      // Exactly one case, one accepted offer — the loser wrote nothing.
      const cases = await db
        .select()
        .from(sosCases)
        .where(eq(sosCases.sosRequestId, fx.requestId));
      assert.equal(cases.length, 1);
      const offers = await db
        .select()
        .from(sosOffers)
        .where(eq(sosOffers.sosRequestId, fx.requestId));
      assert.equal(offers.filter((o) => o.status === "accepted").length, 1);
  });
});

test("a mid-transaction failure leaves zero rows (all-or-nothing)", async (t) => {
  await withCleanFixtures(async () => {
    const fx = await makeSosFixture();

    // The injection trigger needs the TRIGGER privilege; skip honestly when
    // the connection may not create one.
    try {
      await db.execute(sql`
        CREATE TRIGGER sos_case_inject_test
        BEFORE INSERT ON sos_cases FOR EACH ROW
        BEGIN
          IF NEW.patient_symptoms = 'INJECT_FAILURE' THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'injected failure';
          END IF;
        END
      `);
    } catch {
      t.skip("TRIGGER privilege unavailable — injection test skipped");
      return;
    }

    actAsDoctor(fx.doctorId);

    // The marker rides the complaint column into the case insert.
    await db
      .update(sosRequests)
      .set({ complaint: "INJECT_FAILURE" })
      .where(eq(sosRequests.id, fx.requestId));

    const actions = await dispatch();
    await assert.rejects(() => actions.acceptSos(fx.requestId));

      // ALL-OR-NOTHING: the claim rolled back with the refused case insert.
      const [req] = await db.select().from(sosRequests).where(eq(sosRequests.id, fx.requestId));
      assert.equal(req.status, "pending", "the claim was rolled back");
      assert.equal(req.acceptedBy, null, "no doctor is recorded as accepting");

      const cases = await db
        .select()
        .from(sosCases)
        .where(eq(sosCases.sosRequestId, fx.requestId));
      assert.equal(cases.length, 0, "no case row survived");

      const offers = await db
        .select()
        .from(sosOffers)
        .where(eq(sosOffers.sosRequestId, fx.requestId));
    assert.equal(
      offers.filter((o) => o.status !== "broadcast").length,
      0,
      "no offer was flipped"
    );
    await db.execute(sql`DROP TRIGGER IF EXISTS sos_case_inject_test`);
  });
});
