import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { crossBoundarySeries, looksLikeProbing } from "../../authz/probe-report";
import { buildCaller, decide, auditDenial, type AuthzCaller } from "../../authz/authorize";

/**
 * Cross-boundary attempt auditing (specs/tenant-isolation; change task 3.3):
 * repeated out-of-scope attempts surface as an attributable series in the
 * audit log — the probing signature is detectable, not lost in not-found
 * noise.
 */

function caller(userId: number, overrides: Partial<AuthzCaller> = {}): AuthzCaller {
  return {
    userId,
    role: "patient",
    grantedModules: new Set(),
    practiceDoctorIds: null,
    businessScope: null,
    caregiverGrants: new Map(),
    ...overrides,
  };
}

test("repeated out-of-scope attempts aggregate into an attributable probing series", async () => {
  await withCleanFixtures(async () => {
    const prober = await makeUser({ role: "patient" });
    const quietUser = await makeUser({ role: "patient" });

    // The prober sweeps ten distinct object ids — every one denied.
    for (let id = 5000; id < 5010; id++) {
      const c = caller(prober);
      const decision = decide(c, { area: "appointments", operation: "read" }, { accessible: false });
      if (!decision.allowed) {
        await auditDenial({ caller: c, call: { area: "appointments", operation: "read" }, decision, objectId: id, crossBoundary: true });
      }
    }
    // A second denial in another area — the sweep crosses areas too.
    const d2 = decide(caller(prober), { area: "billing", operation: "read" }, { accessible: false });
    if (!d2.allowed) await auditDenial({ caller: caller(prober), call: { area: "billing", operation: "read" }, decision: d2, objectId: 6000, crossBoundary: true });

    // The quiet user makes NO refusals.
    void quietUser;

    const series = await crossBoundarySeries(24 * 3600_000);
    const proberRow = series.find((s) => s.userId === prober);
    assert.ok(proberRow, "the prober's refusals are recorded");
    assert.equal(proberRow.denialCount, 11);
    assert.equal(proberRow.distinctObjects, 11, "each probed id is distinct in the series");
    assert.equal(proberRow.distinctAreas, 2);
    assert.equal(proberRow.crossBoundaryCount, 11, "every refusal is flagged cross-boundary");
    assert.equal(looksLikeProbing(proberRow), true, "the signature is detectable");

    const quietRow = series.find((s) => s.userId === quietUser);
    assert.equal(quietRow, undefined, "a caller with no refusals produces no series");
  });
});

test("a single stale-link refusal is not flagged as probing", () => {
  const series = { userId: 1, denialCount: 1, distinctObjects: 1, distinctAreas: 1, crossBoundaryCount: 1 };
  assert.equal(looksLikeProbing(series), false);
});
