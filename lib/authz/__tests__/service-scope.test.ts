import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { callerForRole } from "../../../tests/helpers/authz-callers";
import { authorizeFloor, callerFor } from "../../authz/http";
import { scopeHasReach } from "../../authz/scope";
import type { AuthzCaller } from "../../authz/authorize";

/**
 * Service/query fail-closed scope (specs/authz-enforcement-coverage —
 * services and query paths enforce the same floor as routes; change tasks
 * 7.1/7.2). A staff caller whose server-resolved scope is EMPTY reaches
 * nothing at the decision layer — before any query runs — so a missing
 * scope resolution can never degrade into an unscoped read. The
 * client-supplied-id half is structural: the wrapper builds scopes from
 * server resolvers only (buildCaller input contract), and the migrated
 * routes pass those resolved scopes into the query layer (pinned by the
 * route audit + doctor-scope/receptionist-scope suites).
 */

test("a staff caller with an empty scope is denied at the decision layer", async () => {
  await withCleanFixtures(async () => {
    // A manager with no clinic assignments resolves an EMPTY business scope
    // (resolveManagerScope returns empty arrays) — the fail-closed case. A
    // doctor always reaches at least their own id, so their floor passes.
    const manager = await makeUser({ role: "manager" });
    const caller = await callerForRole(manager, "manager");
    assert.equal(caller.businessScope?.doctorIds.length ?? -1, 0, "fixture: no assignments resolved");

    const v = await authorizeFloor(
      { id: manager, role: "manager" } as never,
      "staff-admin",
      "list"
    );
    assert.equal(v.ok, false);
    if (!v.ok) {
      assert.equal(v.status, 404);
      assert.equal(v.code, "AUTHZ_SCOPE_DENIED");
    }
  });
});

test("scopeHasReach: the tiers that need a scope fail closed without one", () => {
  const base: AuthzCaller = {
    userId: 1,
    role: "doctor",
    grantedModules: new Set(),
    practiceDoctorIds: null,
    businessScope: null,
    caregiverGrants: new Map(),
  };
  assert.equal(scopeHasReach(base), false);
  assert.equal(scopeHasReach({ ...base, practiceDoctorIds: [] }), false);
  assert.equal(scopeHasReach({ ...base, practiceDoctorIds: [5] }), true);
  assert.equal(scopeHasReach({ ...base, role: "patient" }), true);
  assert.equal(scopeHasReach({ ...base, role: "super_admin" }), true);
});

test("the wrapper's caller context is built from server-resolved scopes only", async () => {
  await withCleanFixtures(async () => {
    const doctor = await makeUser({ role: "doctor" });
    // callerFor takes NO client input — only the session user. The scope
    // arrays come from the database (getPracticeDoctorIds et al.).
    const caller = await callerFor({ id: doctor, role: "doctor" } as never);
    assert.deepEqual(caller.practiceDoctorIds, [doctor]);
  });
});
