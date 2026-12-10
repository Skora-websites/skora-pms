/**
 * Business-scope resolution matrix (super-admin audit 2026-12-09, F2 + M4).
 *
 * Pins what the owner and manager scope resolvers do with deactivated
 * businesses and clinics, against REAL fixture rows through the app's own db
 * singleton (see tests/helpers/db.ts for why fixtures are committed, not
 * rolled back):
 *
 *   owner (admin)   · active business  → sees its clinics and doctors
 *                   · inactive business → empty scope (existing invariant)
 *   manager         · active clinic of an active business → in scope
 *                   · inactive clinic of an active business → dropped (M4)
 *                   · active clinic of an INACTIVE business → dropped (F2 —
 *                     the resolver used to keep the business in scope here,
 *                     disagreeing with the owner and super-admin resolvers)
 *   doctor scope    · doctorIdsForClinics unions active members with clinic
 *                     owners, even when the owner holds no member row
 *
 * The super-admin resolver is deliberately NOT exercised: it reads every
 * active business in the shared dev database and cannot be scoped to
 * fixtures.
 *
 * HOW scope.ts IS LOADED: it imports `redirect` from `next/navigation`,
 * which cannot be imported under the runner's react-server condition (it
 * pulls Next's client React and dies) — the same obstacle
 * lib/dispatch/__tests__/tier.test.ts solves with a local
 * `module.registerHooks` resolve hook. The redirect goes to
 * tests/helpers/next-stubs.ts, and `../scope` is imported DYNAMICALLY after
 * the hook registers, because a static import would hoist above it and load
 * the real `next/navigation` first.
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
  assignManager,
  linkBusinessClinic,
  makeBusiness,
  makeClinic,
  makeUser,
} from "../../../tests/helpers/fixtures";
import { eq } from "drizzle-orm";
import { db } from "../../../lib/db";
import { businesses, doctorClinics } from "../../../lib/db/schema";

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

type ScopeModule = typeof import("../scope");

let cached: ScopeModule | undefined;

/**
 * Import the scope module once — DYNAMIC (see header): a static import would
 * hoist above `registerHooks` and load the real `next/navigation`.
 */
async function scope(): Promise<ScopeModule> {
  cached ??= await import("../scope");
  return cached;
}

test("owner sees an active business's clinics and doctors", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "admin" });
    const memberDoctor = await makeUser({ role: "doctor" });
    const clinic = await makeClinic(owner);
    await addClinicMember(clinic, memberDoctor);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);

    const { resolveOwnerScope } = await scope();
    const result = await resolveOwnerScope(owner);
    assert.deepEqual(result.businessIds, [business]);
    assert.deepEqual(result.clinicIds, [clinic]);
    assert.ok(result.doctorIds.includes(owner), "clinic owner must be in scope");
    assert.ok(result.doctorIds.includes(memberDoctor), "active member must be in scope");
  });
});

test("owner loses an inactive business entirely", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "admin" });
    const clinic = await makeClinic(owner);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);
    await db.update(businesses).set({ isActive: false }).where(eq(businesses.id, business));

    const { resolveOwnerScope } = await scope();
    const result = await resolveOwnerScope(owner);
    assert.deepEqual(result.businessIds, []);
    assert.deepEqual(result.clinicIds, []);
    assert.deepEqual(result.doctorIds, []);
  });
});

test("manager sees an assigned active clinic of an active business", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const manager = await makeUser({ role: "manager" });
    const clinic = await makeClinic(owner);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);
    await assignManager(manager, clinic, business);

    const { resolveManagerScope } = await scope();
    const result = await resolveManagerScope(manager);
    assert.deepEqual(result.businessIds, [business]);
    assert.deepEqual(result.clinicIds, [clinic]);
    assert.ok(result.doctorIds.includes(owner));
  });
});

test("manager drops an inactive clinic (M4)", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const manager = await makeUser({ role: "manager" });
    const clinic = await makeClinic(owner);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);
    await assignManager(manager, clinic, business);
    await db.update(doctorClinics).set({ isActive: false }).where(eq(doctorClinics.id, clinic));

    const { resolveManagerScope } = await scope();
    const result = await resolveManagerScope(manager);
    assert.deepEqual(result.businessIds, []);
    assert.deepEqual(result.clinicIds, []);
    assert.deepEqual(result.doctorIds, []);
  });
});

test("manager drops an active clinic of an inactive business (F2)", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const manager = await makeUser({ role: "manager" });
    const clinic = await makeClinic(owner);
    const business = await makeBusiness(owner);
    await linkBusinessClinic(business, clinic);
    await assignManager(manager, clinic, business);
    await db.update(businesses).set({ isActive: false }).where(eq(businesses.id, business));

    const { resolveManagerScope } = await scope();
    const result = await resolveManagerScope(manager);
    assert.deepEqual(result.businessIds, [], "a deactivated business must not stay in a manager's scope");
    assert.deepEqual(result.clinicIds, []);
    assert.deepEqual(result.doctorIds, []);
  });
});

test("doctorIdsForClinics unions active members with the clinic owner", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const member = await makeUser({ role: "doctor" });
    const clinic = await makeClinic(owner);
    await addClinicMember(clinic, member);

    const { doctorIdsForClinics } = await scope();
    const ids = await doctorIdsForClinics([clinic]);
    assert.ok(ids.includes(owner), "owner counts even without a member row (legacy-gap union)");
    assert.ok(ids.includes(member));
    assert.equal(ids.length, 2);
  });
});
