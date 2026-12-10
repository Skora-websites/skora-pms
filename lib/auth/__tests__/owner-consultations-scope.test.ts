/**
 * D1 owner-parity — consultations scoping (live-site audit item 5b).
 *
 * The live /admin/consultations page showed "No consultations yet". Local HEAD
 * was verified clean through the REAL code path (resolveOwnerScope →
 * getConsultations) via a one-off audit script: scope.doctorIds resolved to the
 * clinic's doctors and the seeded consultation row came back. These tests pin
 * that contract so scope or query drift fails CI instead of only on live:
 *
 *   1. The owner sees consultations recorded by EVERY doctor in their business
 *      scope — the clinic owner AND active member doctors (owner-parity).
 *   2. Consultations recorded by doctors outside the business's clinics never
 *      reach the owner's list (tenancy boundary).
 *   3. An empty doctor scope short-circuits to an empty page (the guard in
 *      getConsultations) — a doctor-less business shows the empty state, not
 *      an error.
 *
 * HOW scope.ts IS LOADED: it imports `redirect` from `next/navigation`, which
 * cannot be imported under the runner's react-server condition (it pulls
 * Next's client React and dies) — the same obstacle business-scope.test.ts
 * solves with a local `module.registerHooks` resolve hook. The redirect goes
 * to tests/helpers/next-stubs.ts, and `../scope` is imported DYNAMICALLY after
 * the hook registers, because a static import would hoist above it and load
 * the real `next/navigation` first. `lib/queries/doctor.ts` imports no auth or
 * navigation modules, so `getConsultations` is imported statically.
 *
 * Run: npm run test
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";
// FIRST: tests/helpers/db runs `import "dotenv/config"` at module scope, so it
// must evaluate before anything that touches lib/db (which throws without
// DATABASE_URL) — same import order every other DB-backed suite uses.
import { withCleanFixtures } from "../../../tests/helpers/db";
import {
  addClinicMember,
  linkBusinessClinic,
  makeBusiness,
  makeClinic,
  makePatient,
  makeUser,
} from "../../../tests/helpers/fixtures";
import { and, eq } from "drizzle-orm";
import { db } from "../../../lib/db";
import { consultations, users } from "../../../lib/db/schema";
import { getConsultations } from "../../../lib/queries/doctor";

/**
 * `node:module` types predate `registerHooks`; the runtime has it (Node 26),
 * so the shape is asserted on a named const (same as tier.test.ts).
 */
type ModuleWithHooks = {
  registerHooks: (hooks: {
    resolve: (
      specifier: string,
      context: unknown,
      nextResolve: (specifier: string, context: unknown) => { url: string }
    ) => { url: string; shortCircuit: boolean };
  }) => void;
};

const moduleWithHooks = nodeModule as unknown as ModuleWithHooks;

const SPECIFIER_STUBS: Record<string, string> = {
  "next/navigation": "../../../tests/helpers/next-stubs.ts",
};

const STUB_URLS = Object.values(SPECIFIER_STUBS).map(
  (relative) => new URL(relative, import.meta.url).href
);

moduleWithHooks.registerHooks({
  resolve(specifier, context, nextResolve) {
    const stubIndex = Object.keys(SPECIFIER_STUBS).indexOf(specifier);
    // Every branch must declare shortCircuit: the synchronous hook chain
    // rejects a resolution that does not.
    if (stubIndex !== -1) {
      return { url: STUB_URLS[stubIndex], shortCircuit: true };
    }
    return { url: nextResolve(specifier, context).url, shortCircuit: true };
  },
});

type ScopeModule = typeof import("../../auth/scope");

let cached: ScopeModule | undefined;

/**
 * Import the scope module once — DYNAMIC (see header): a static import would
 * hoist above `registerHooks` and load the real `next/navigation`.
 */
async function scope(): Promise<ScopeModule> {
  cached ??= await import("../../auth/scope");
  return cached;
}

/** Insert a consultation row written by `doctorId` for `patientId`. */
async function makeConsultation(opts: {
  doctorId: number;
  patientId: number;
  patientName: string;
}): Promise<number> {
  const [r] = await db
    .insert(consultations)
    .values({
      doctorId: opts.doctorId,
      patientId: opts.patientId,
      consultationDate: new Date("2026-11-21T09:58:45Z"),
      diagnosisNote: `${opts.patientName} — fixture diagnosis`,
    })
    .$returningId();
  return Number(r.id);
}

test("the owner sees consultations recorded by every in-scope doctor (D1 owner-parity)", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "admin", name: "Clinic Owner" });
    const memberDoctor = await makeUser({ role: "doctor", name: "Member Doctor" });
    const clinic = await makeClinic(owner);
    await addClinicMember(clinic, memberDoctor);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);

    const ownerPatient = await makePatient(owner);
    const memberPatient = await makePatient(memberDoctor);
    // The list renders `users.name` (the patient's USER row), so capture the
    // real names — makePatient mints its own "Fixture patient …" names.
    const patientName = async (id: number) =>
      (await db.select({ name: users.name }).from(users).where(eq(users.id, id)))[0].name;
    const ownerPatientName = await patientName(ownerPatient);
    const memberPatientName = await patientName(memberPatient);
    await makeConsultation({
      doctorId: owner,
      patientId: ownerPatient,
      patientName: "Owner Patient",
    });
    await makeConsultation({
      doctorId: memberDoctor,
      patientId: memberPatient,
      patientName: "Member Patient",
    });

    const { resolveOwnerScope } = await scope();
    const result = await resolveOwnerScope(owner);
    const { rows } = await getConsultations(result.doctorIds, { page: 1 });
    const names = rows.map((r) => r.patientName);
    const actual = JSON.stringify({ doctorIds: result.doctorIds, names });
    assert.ok(
      names.includes(ownerPatientName),
      `the owner must see consultations they recorded themselves — ${actual}`
    );
    assert.ok(
      names.includes(memberPatientName),
      `the owner must see consultations recorded by an active member doctor — ${actual}`
    );
  });
});

test("consultations from doctors outside the business's clinics never reach the owner's list", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "admin", name: "Clinic Owner" });
    const clinic = await makeClinic(owner);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);
    const inPatient = await makePatient(owner);
    const patientName = async (id: number) =>
      (await db.select({ name: users.name }).from(users).where(eq(users.id, id)))[0].name;
    const inPatientName = await patientName(inPatient);
    await makeConsultation({
      doctorId: owner,
      patientId: inPatient,
      patientName: "In-scope Patient",
    });

    // A second clinic NOT linked into the owner's business: its doctor's
    // consultations are out of scope, whatever rows exist in the DB.
    const outDoctor = await makeUser({ role: "doctor", name: "Outside Doctor" });
    await makeClinic(outDoctor);
    const outPatient = await makePatient(outDoctor);
    const outPatientName = await patientName(outPatient);
    await makeConsultation({
      doctorId: outDoctor,
      patientId: outPatient,
      patientName: "Out-of-scope Patient",
    });

    const { resolveOwnerScope } = await scope();
    const result = await resolveOwnerScope(owner);
    assert.ok(!result.doctorIds.includes(outDoctor), "the unlinked doctor must not be in scope");

    const { rows } = await getConsultations(result.doctorIds, { page: 1 });
    const names = rows.map((r) => r.patientName);
    assert.ok(names.includes(inPatientName), "in-scope rows must still come back");
    assert.ok(
      !names.includes(outPatientName),
      `out-of-scope consultations must never leak into the owner's list — got: ${JSON.stringify(names)}`
    );
  });
});

test("an empty doctor scope short-circuits to an empty page", async () => {
  // Direct pin of the guard: a business with no clinics resolves no doctors,
  // and getConsultations must return the empty page — not throw on an empty
  // inArray (drizzle throws on an empty value list).
  const { rows, hasMore } = await getConsultations([], { page: 1 });
  assert.deepEqual(rows, []);
  assert.equal(hasMore, false);
});

test("soft-deleted consultations are excluded from the owner's list", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "admin", name: "Clinic Owner" });
    const clinic = await makeClinic(owner);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);
    const patient = await makePatient(owner);
    const liveId = await makeConsultation({
      doctorId: owner,
      patientId: patient,
      patientName: "Live Patient",
    });
    const deletedId = await makeConsultation({
      doctorId: owner,
      patientId: patient,
      patientName: "Deleted Patient",
    });
    await db
      .update(consultations)
      .set({ deletedAt: new Date() })
      .where(and(eq(consultations.id, deletedId), eq(consultations.doctorId, owner)));

    const { resolveOwnerScope } = await scope();
    const result = await resolveOwnerScope(owner);
    const { rows } = await getConsultations(result.doctorIds, { page: 1 });
    const ids = rows.map((r) => r.id);
    assert.ok(ids.includes(liveId), "live rows must come back");
    assert.ok(!ids.includes(deletedId), "soft-deleted rows must be excluded");
  });
});
