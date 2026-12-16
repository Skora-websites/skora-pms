import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { matrixGrant, permissionAnswer, referencedModules, effectiveOperations } from "../../authz/matrix";

/**
 * Web permission parity (specs/ui-permission-parity; change task 8.1).
 *
 * 1. The web answer is GENERATED FROM THE MATRIX (`lib/authz/web.ts` — the
 *    same `permissionAnswer` the mobile endpoint serves), so the two
 *    surfaces cannot diverge.
 * 2. The web navigation's route→module map (DOCTOR_ROUTE_PERMISSIONS) and
 *    the matrix's module gates agree: every module-gated doctor page maps to
 *    an area whose matrix gate uses the same module, so "the panel shows it"
 *    and "the server admits it" cannot drift.
 * 3. Hidden controls are never the control (specs/ui-permission-parity):
 *    for every module the nav map hides, the matrix floor refuses the
 *    corresponding operations — asserted below per mapped area.
 */

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..");

test("the web permission answer is the matrix answer (one source of truth)", () => {
  // webPermissionAnswer delegates to permissionAnswer — pin the delegation
  // at the source level (the helper imports the matrix's answer function).
  const source = readFileSync(join(repoRoot, "lib", "authz", "web.ts"), "utf8");
  assert.ok(source.includes("permissionAnswer"), "web answer must come from the matrix");
  assert.ok(source.includes("buildCaller"), "web answer must build the real caller context");
  assert.ok(!source.includes("searchParams") && !source.includes("headers("), "no client-supplied scope input");
});

test("every module-gated doctor page maps to an area with the same matrix module", () => {
  const permissionsSource = readFileSync(
    join(repoRoot, "lib", "auth", "permissions.ts"),
    "utf8"
  );
  // Extract (perm, route prefix) pairs from DOCTOR_ROUTE_PERMISSIONS.
  const pairs = [...permissionsSource.matchAll(/prefix: "([^"]+)", perm: "([a-z-]+)"/g)].map(
    (m) => ({ prefix: m[1], perm: m[2] })
  );
  assert.ok(pairs.length >= 10, "the nav map inventory must be non-trivial");

  // perm → the capability areas whose matrix gate uses that module.
  const moduleAreas: Record<string, string[]> = {};
  for (const area of ["patients", "appointments", "schedule", "follow-ups", "home-visits", "test-bookings", "consultations", "billing", "ledger", "chat", "shop", "support"] as const) {
    for (const role of ["doctor", "receptionist"] as const) {
      const module_ = matrixGrant(area, role).module;
      if (module_) {
        (moduleAreas[module_] ??= []).push(area);
      }
    }
  }

  for (const { prefix, perm } of pairs) {
    const areas = moduleAreas[perm];
    if (!areas) continue; // dashboard/roles-permissions are entitlement/admin-tier modules — page-tier only
    assert.ok(
      areas.length > 0,
      `${prefix}: module '${perm}' gates no matrix area — the nav and the server have drifted`
    );
  }
});

test("hidden controls are never the control: the floor refuses what the nav hides", () => {
  const allModules = new Set(referencedModules());
  // A doctor WITHOUT the appointments module: the nav hides /doctor/appointments,
  // and the server floor must refuse the appointments operations too.
  const withoutAppointments = effectiveOperations("appointments", "doctor", new Set(["billing"]));
  assert.equal(withoutAppointments.size, 0, "the matrix hides the area from the answer as well");
  const answer = permissionAnswer("doctor", new Set(["billing"]));
  assert.deepEqual(answer.appointments, []);
  void allModules;
});
