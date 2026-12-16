import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { buildCaller, decide } from "../../authz/authorize";
import type { AuthzCaller } from "../../authz/authorize";

/**
 * The authorization decision API (specs/authz-core; change task 1.3):
 * deny by default, client-supplied scope values inert, structured denials
 * with the disclosure policy's 403/404 split.
 */

function caller(overrides: Partial<AuthzCaller> = {}): AuthzCaller {
  return {
    userId: 1,
    role: "doctor",
    grantedModules: new Set<string>(),
    practiceDoctorIds: null,
    businessScope: null,
    caregiverGrants: new Map<number, Set<string>>(),
    ...overrides,
  };
}

test("deny by default: a role with no matrix cell is refused with 403", () => {
  const d = decide(caller({ role: "receptionist" }), { area: "prescriptions", operation: "create" }, null);
  assert.equal(d.allowed, false);
  if (!d.allowed) {
    assert.equal(d.status, 403);
    assert.equal(d.code, "AUTHZ_ROLE_DENIED");
  }
});

test("role authority present but object outside scope → 404-equivalent scope denial", () => {
  const d = decide(
    caller({ grantedModules: new Set(["appointments"]) }),
    { area: "appointments", operation: "read" },
    { accessible: false }
  );
  assert.equal(d.allowed, false);
  if (!d.allowed) {
    assert.equal(d.status, 404, "a guessable id space answers 404, not 403");
    assert.equal(d.code, "AUTHZ_SCOPE_DENIED");
  }
});

test("an in-scope object allows the operation", () => {
  const d = decide(caller({ grantedModules: new Set(["billing"]) }), { area: "billing", operation: "create" }, {
    accessible: true,
  });
  assert.equal(d.allowed, true);
});

test("the module gate denies a module-gated role without the grant (403, role class)", () => {
  const d = decide(caller({ role: "receptionist", grantedModules: new Set() }), { area: "billing", operation: "create" }, {
    accessible: true,
  });
  assert.equal(d.allowed, false);
  if (!d.allowed) assert.equal(d.code, "AUTHZ_ROLE_DENIED");
});

test("admin owners bypass the module gate; managers do not", () => {
  const admin = decide(caller({ role: "admin" }), { area: "billing", operation: "create" }, {
    accessible: true,
  });
  assert.equal(admin.allowed, true);

  const manager = decide(caller({ role: "manager", grantedModules: new Set() }), { area: "billing", operation: "create" }, {
    accessible: true,
  });
  assert.equal(manager.allowed, false);
});

test("unknown roles normalize to patient — the most restrictive tier", async () => {
  await withCleanFixtures(async () => {
    const user = await makeUser({ role: "doctor" });
    // A forged role string resolves to 'patient' in the caller context.
    const c = await buildCaller({ userId: user, role: "super_admin_from_header" });
    assert.equal(c.role, "patient");
    const d = decide(c, { area: "clinical-notes", operation: "create" }, { accessible: true });
    assert.equal(d.allowed, false);
  });
});
