import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import {
  CLINICAL_FIELDS,
  FINANCIAL_FIELDS,
  IDENTITY_FIELDS,
  fieldDenial,
  restrictedWriteFields,
  zRefuseRestrictedFields,
} from "../../authz/fields";
import type { AuthzCaller } from "../../authz/authorize";

/**
 * Field-level write restrictions (specs/authz-core — field-level restrictions
 * bound what a write may change; change task 1.3): identity fields are never
 * generic-surface writable, clinical content refuses non-prescriber writers
 * regardless of module grants, financial fields require the financial
 * permission, and refusals NAME the field instead of silently dropping it.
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

test("identity and authorization fields are restricted for every caller tier", () => {
  for (const role of ["patient", "doctor", "receptionist", "manager", "admin", "super_admin"] as const) {
    const restricted = restrictedWriteFields(caller({ role }), "staff-admin");
    for (const f of IDENTITY_FIELDS) {
      assert.ok(restricted.has(f), `${role} must not write ${f}`);
    }
  }
});

test("a receptionist holding the module still cannot submit clinical fields", () => {
  // Consultations is a clinical area: the matrix leaves the receptionist
  // read-only, so EVERY field is restricted — the field layer is the second
  // line behind the floor (specs/authz-core).
  const c = caller({ role: "receptionist", grantedModules: new Set(["consultations"]) });
  const denial = fieldDenial(
    { followUpStatus: "scheduled", diagnosisNote: "Type 2 diabetes" },
    c,
    "consultations"
  );
  assert.ok(denial);
  assert.equal(denial!.field, "diagnosisNote");
  void CLINICAL_FIELDS;
});

test("fieldDenial names the first restricted field and passes clean payloads", () => {
  const c = caller({ role: "receptionist", grantedModules: new Set(["appointments"]) });
  assert.deepEqual(fieldDenial({ status: "confirmed", time: "11:00" }, c, "appointments"), null);
  const id = fieldDenial({ role: "admin" }, c, "appointments");
  assert.ok(id);
  assert.equal(id!.field, "role");
});

test("financial fields require the area's financial permission", () => {
  // A receptionist with the billing module but no financial permission:
  // non-financial fields pass, financial fields are refused.
  const c = caller({ role: "receptionist", grantedModules: new Set(["billing"]) });
  assert.deepEqual(fieldDenial({ notes: "follow-up" }, c, "billing"), null);
  const d = fieldDenial({ totalAmount: "100.00" }, c, "billing");
  assert.ok(d);
  assert.equal(d!.field, "totalAmount");

  // Holding a financial permission for the area unlocks the fields.
  const payer = caller({ role: "receptionist", grantedModules: new Set(["billing", "billing-edit"]) });
  assert.deepEqual(fieldDenial({ totalAmount: "100.00" }, payer, "billing"), null);
  void FINANCIAL_FIELDS;
});

test("owner-tier admins bypass the financial field gate; managers must hold the permission", () => {
  const owner = caller({ role: "admin" });
  assert.deepEqual(fieldDenial({ amount: "5" }, owner, "ledger"), null);
  const manager = caller({ role: "manager", grantedModules: new Set(["income-expense"]) });
  const d = fieldDenial({ amount: "5" }, manager, "ledger");
  assert.ok(d);
  assert.equal(d!.field, "amount");
});

test("a caller with no write authority has every area field restricted", () => {
  const c = caller({ role: "manager" }); // prescriptions: manager is read-only
  const restricted = restrictedWriteFields(c, "prescriptions");
  assert.ok(restricted.has("prescriptionStatus"));
  assert.ok(restricted.has("medicationsNote"));
});

test("zRefuseRestrictedFields fails the parse naming the field, never silently strips", () => {
  const schema = z.object({ status: z.string(), role: z.string().optional() });
  const c = caller({ role: "receptionist", grantedModules: new Set(["appointments"]) });
  const guarded = zRefuseRestrictedFields(schema, c, "appointments");
  const bad = guarded.safeParse({ status: "confirmed", role: "admin" });
  assert.equal(bad.success, false);
  if (!bad.success) {
    const issue = bad.error.issues[0];
    assert.equal(issue.path[0], "role");
    assert.match(issue.message, /^AUTHZ_FIELD_DENIED:/);
  }
  const good = guarded.safeParse({ status: "confirmed" });
  assert.equal(good.success, true);
});
