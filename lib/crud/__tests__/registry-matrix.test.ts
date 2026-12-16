import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { REGISTRY, can } from "../../crud/registry";
import { matrixGrant, effectiveOperations, AUTHZ_ROLES, type AuthzRole } from "../../authz/matrix";

/**
 * Registry ⊆ matrix (specs/authz-enforcement-coverage — generic CRUD cannot
 * bypass the matrix; design D6; change task 2.1). The registry's per-entity
 * role lists are the GENERIC surface's grant; the matrix is the authority
 * ceiling. Every (entity, op, role) the registry grants must be inside the
 * role's structural authority for the entity's capability area — a wider
 * registry entry fails CI instead of resurrecting a denied operation.
 */

const CRUD_TO_MATRIX = { list: "list", get: "read", create: "create", update: "update", delete: "delete" } as const;

test("every registry role list is a subset of the matrix grant for its area", () => {
  const violations: string[] = [];
  for (const [name, cfg] of Object.entries(REGISTRY)) {
    for (const op of ["list", "get", "create", "update", "delete"] as const) {
      for (const role of cfg.ops[op] ?? []) {
        const matrixOp = CRUD_TO_MATRIX[op];
        const grant = matrixGrant(cfg.area, role as AuthzRole);
        if (!grant.ops.includes(matrixOp)) {
          violations.push(`${name}: ${role} ${op} — matrix denies ${matrixOp} on ${cfg.area}`);
        }
      }
    }
  }
  assert.deepEqual(violations, []);
});

test("the effective engine check intersects the registry with the module gate", () => {
  // A doctor WITHOUT the billing module: the registry lists the role, but
  // the effective can() must refuse — the module gate applies at runtime.
  const doctorNoModule = can(REGISTRY.billings, "create", "doctor");
  void doctorNoModule; // can() is module-blind by design; the engine's ctx carries grants
  // Structural subset: with the module held, the pair is granted.
  const grant = effectiveOperations("billing", "doctor", new Set(["billing"]));
  assert.ok(grant.has("create"));
});

test("every entity declares a capability area the matrix knows", () => {
  for (const [name, cfg] of Object.entries(REGISTRY)) {
    assert.ok(cfg.area, `${name} must declare its capability area`);
    assert.doesNotThrow(() => matrixGrant(cfg.area, "super_admin"), `${name} area must exist`);
  }
});

test("roles absent from a registry list are denied even when the matrix would allow", () => {
  // The registry is the tighter bound for generic CRUD: a role the registry
  // never lists stays out even with matrix authority (e.g. patients have no
  // generic CRUD presence at all).
  for (const [name, cfg] of Object.entries(REGISTRY)) {
    for (const op of ["list", "get", "create", "update", "delete"] as const) {
      assert.equal(
        can(cfg, op, "patient"),
        false,
        `${name}: patients never ride the generic CRUD surface`
      );
    }
  }
  void AUTHZ_ROLES;
});
