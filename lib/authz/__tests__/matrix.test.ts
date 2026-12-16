import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { eq, inArray } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { permissions, modelHasPermissions } from "../../../lib/db/schema";
import {
  AUTHZ_ROLES,
  capabilityAreas,
  effectiveOperations,
  matrixGrant,
  permissionAnswer,
  referencedModules,
} from "../../authz/matrix";

/**
 * The permission matrix (specs/authz-core; change task 1.2): one reviewed
 * source of truth, deny by default, structural clinical rules baked in, and
 * every spatie module it references actually seeded.
 */

test("every matrix cell only grants declared operations and the shapes are total", () => {
  for (const area of capabilityAreas()) {
    for (const role of AUTHZ_ROLES) {
      const grant = matrixGrant(area, role);
      for (const op of grant.ops) {
        assert.ok(["list", "read", "create", "update", "delete"].includes(op));
      }
    }
  }
});

test("deny by default: an unknown combination grants nothing", () => {
  // The admin tier is staff/admin only — patients and doctors hold nothing
  // in staff administration or business settings.
  assert.equal(matrixGrant("staff-admin", "patient").ops.length, 0);
  assert.equal(matrixGrant("business-settings", "patient").ops.length, 0);
  assert.equal(matrixGrant("business-settings", "doctor").ops.length, 0);
  assert.equal(matrixGrant("business-settings", "receptionist").ops.length, 0);
  // Clinical content: patients hold only SELF-OWNED reads of their own
  // prescriptions; refill REQUESTS live in their own area. The encounter
  // areas (clinical-notes, certificates) have no patient cell at all.
  const patientPrescriptions = matrixGrant("prescriptions", "patient");
  assert.deepEqual([...patientPrescriptions.ops].sort(), ["list", "read"]);
  assert.equal(patientPrescriptions.selfOnly, true);
  assert.equal(matrixGrant("clinical-notes", "patient").ops.length, 0);
  assert.equal(matrixGrant("certificates", "patient").ops.length, 0);
});

test("the clinical structural rule: receptionist WRITES are impossible", () => {
  for (const area of ["consultations", "prescriptions", "clinical-notes", "certificates"] as const) {
    const g = matrixGrant(area, "receptionist");
    for (const op of ["create", "update", "delete"] as const) {
      assert.equal(
        g.ops.includes(op),
        false,
        `receptionist must hold no ${op} on ${area} — structurally`
      );
    }
  }
  // Appointments stay logistical: receptionist keeps the full lifecycle.
  assert.ok(matrixGrant("appointments", "receptionist").ops.includes("update"));
});

test("the module gate: role authority ∩ granted modules", () => {
  // A doctor WITHOUT the billing module may not bill…
  assert.equal(effectiveOperations("billing", "doctor", new Set()).size, 0);
  // …and WITH it, may.
  assert.ok(effectiveOperations("billing", "doctor", new Set(["billing"])).has("create"));
  // Admin-tier owners bypass the module gate (requireAdminTier parity).
  assert.ok(effectiveOperations("billing", "admin", new Set()).has("create"));
  // super_admin bypasses everything.
  assert.ok(effectiveOperations("billing", "super_admin", new Set()).has("delete"));
  // A manager needs the module, exactly like today.
  assert.equal(effectiveOperations("billing", "manager", new Set(["appointments"])).size, 0);
  assert.ok(effectiveOperations("billing", "manager", new Set(["billing"])).has("update"));
});

test("patient authority is selfOnly everywhere it exists", () => {
  for (const area of capabilityAreas()) {
    const g = matrixGrant(area, "patient");
    if (g.ops.length > 0) {
      // Exceptions: `content` is global editorial material (articles) and
      // `schedule` patient reads are slot availability — booking-prerequisite
      // data with no patient-owned records behind them. There is no object
      // scope to confine, so selfOnly is meaningless there. Every area that
      // touches patient-owned records MUST stay selfOnly.
      if (area === "content" || area === "schedule") continue;
      assert.equal(g.selfOnly, true, `patient access on ${area} must be selfOnly`);
    }
  }
});

test("the permission answer mirrors the matrix — the UI and enforcement share one source", () => {
  const answer = permissionAnswer("receptionist", new Set(["appointments", "billing"]));
  assert.deepEqual(answer.appointments.sort(), ["create", "delete", "list", "read", "update"]);
  // No billing module granted → empty there.
  const withoutBilling = permissionAnswer("receptionist", new Set(["appointments"]));
  assert.deepEqual(withoutBilling.billing, []);
  // Clinical areas stay read-only for receptionists in the answer too.
  assert.deepEqual(
    answer.prescriptions.filter((op) => op !== "list" && op !== "read"),
    []
  );
});

test("seed parity: every spatie module the matrix references is seeded", async () => {
  await withCleanFixtures(async () => {
    const modules = referencedModules();
    assert.ok(modules.length >= 10, "the matrix gates a real module set");
    const rows = await db
      .select({ name: permissions.name })
      .from(permissions)
      .where(inArray(permissions.name, [...modules]));
    const seeded = new Set(rows.map((r) => r.name));
    for (const m of modules) {
      assert.ok(seeded.has(m), `module '${m}' must exist in the permissions table (seed/migration)`);
    }
    void eq;
    void modelHasPermissions;
    void makeUser;
  });
});
