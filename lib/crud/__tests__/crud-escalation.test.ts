import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { can, resolveCrudScope, REGISTRY, type EntityConfig } from "../../crud/registry";
import { updateEntity } from "../../crud/engine";
import { CrudError } from "../../crud/engine";
import { makeUser } from "../../../tests/helpers/fixtures";
import { withCleanFixtures } from "../../../tests/helpers/db";
import type { CurrentUser } from "../../../lib/auth/user";

/**
 * Generic CRUD cannot bypass the matrix (specs/authz-enforcement-coverage;
 * change tasks 2.1/2.2): the matrix is the ceiling over the registry's role
 * lists, and the identity/authorization columns (role, password, patient
 * ownership anchor) are unwritable through PUT for every caller tier.
 */

test("the matrix ceiling refuses an operation the registry would allow", () => {
  // A registry-shaped config granting a patient update on staff-admin rows:
  // the patient role has NO staff-admin cell at all, so can() must refuse.
  // (Doctors hold the area module-gated since the parity sweep — they run
  // practice-level role management at /doctor/roles.)
  const cfg = {
    area: "staff-admin",
    ops: { update: ["patient"] },
  } as unknown as EntityConfig;
  assert.equal(can(cfg, "update", "patient"), false);
});

test("a matrix-granted, registry-listed operation passes can()", () => {
  const cfg = {
    area: "billing",
    ops: { create: ["doctor"] },
  } as unknown as EntityConfig;
  // can() is module-blind (the engine's ctx carries the grants); the
  // structural pair doctor+billing is granted.
  assert.equal(can(cfg, "create", "doctor"), true);
});

test("PUT cannot change role, password or the patient-ownership anchor — any tier", async () => {
  await withCleanFixtures(async () => {
    const target = await makeUser({ role: "patient" });
    const caller = await makeUser({ role: "admin" });
    const ctx = await resolveCrudScope({ id: caller, role: "admin" } as CurrentUser);

    for (const body of [
      { role: "super_admin" },
      { password: "attacker-chosen-hash" },
      { referenceRoleId: 999 },
    ]) {
      await assert.rejects(
        () => updateEntity(REGISTRY.users, "users", ctx, target, body),
        (err: unknown) => err instanceof CrudError && err.status === 422,
        `PUT ${Object.keys(body)[0]} must be refused`
      );
    }
  });
});
