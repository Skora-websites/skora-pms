import "server-only";

import type { z } from "zod";

import type { AuthzCaller } from "./authorize";
import { matrixGrant, effectiveOperations, type CapabilityArea } from "./matrix";

/**
 * Field-level write restrictions (specs/authz-core — field-level restrictions
 * bound what a write may change; design D5).
 *
 * An ALLOWED operation may still not touch every field: identity and
 * authorization columns belong to dedicated flows, clinical content refuses
 * non-prescriber writers regardless of module grants, and financial amounts
 * move only under the area's financial permission. Submitted values for a
 * restricted field are REFUSED with `AUTHZ_FIELD_DENIED` naming the field —
 * never silently dropped, so client/server disagreement surfaces instead of
 * hiding.
 */

/** Identity and authorization columns — generic surfaces never accept them. */
export const IDENTITY_FIELDS: readonly string[] = [
  "role",
  "permissions",
  "permission",
  "password",
  "passwordHash",
  "isActive",
];

/**
 * Clinical content fields per area — the free-text and structured values that
 * carry diagnosis, treatment and prescriber decisions. A caller the matrix
 * denies clinical writes (receptionist structural rule, non-doctor tiers)
 * may not submit ANY of these, even inside an otherwise-permitted write.
 */
export const CLINICAL_FIELDS: Partial<Record<CapabilityArea, readonly string[]>> = {
  appointments: ["note"],
  consultations: [
    "symptomsNote",
    "examinationNote",
    "diagnosisNote",
    "labNote",
    "medicalHistory",
    "privateNotes",
    "medicalRecords",
    "labResults",
    "medicationsNote",
    "additionalNotes",
    "followUpComment",
    "prescriptionStatus",
  ],
  prescriptions: ["prescriptionStatus", "medicationsNote", "items", "dosage", "instructions"],
  "clinical-notes": [
    "symptomsNote",
    "examinationNote",
    "diagnosisNote",
    "privateNotes",
    "medicalRecords",
    "labResults",
  ],
  certificates: [
    "diagnosis",
    "certificateType",
    "restFromDate",
    "restToDate",
    "fitToResumeDate",
    "doctorRemarks",
    "status",
  ],
};

/** Financial fields per area — amounts, settlements and payment status. */
export const FINANCIAL_FIELDS: Partial<Record<CapabilityArea, readonly string[]>> = {
  billing: [
    "totalAmount",
    "receivedAmount",
    "pendingAmount",
    "paymentMethod",
    "paymentDetails",
    "status",
    "claimStatus",
    "insuranceProvider",
    "policyNumber",
    "memberId",
  ],
  ledger: ["amount", "type", "status", "incomeTypeId", "expenseTypeId"],
};

/** The spatie permission PREFIX that conveys financial write authority per area. */
const FINANCIAL_PERMISSION_PREFIX: Partial<Record<CapabilityArea, readonly string[]>> = {
  billing: ["billing-"],
  ledger: ["income-expense-"],
};

function holdsFinancialPermission(caller: AuthzCaller, area: CapabilityArea): boolean {
  const prefixes = FINANCIAL_PERMISSION_PREFIX[area];
  if (!prefixes) return false;
  for (const granted of caller.grantedModules) {
    if (prefixes.some((p) => granted.startsWith(p))) return true;
  }
  return false;
}

/**
 * The fields the caller may NOT submit for a write in this area. An empty
 * write authority still yields the identity fields (the operation itself is
 * refused at the floor — this set is the second line, not the first).
 */
export function restrictedWriteFields(caller: AuthzCaller, area: CapabilityArea): ReadonlySet<string> {
  const grant = matrixGrant(area, caller.role);
  const ops = effectiveOperations(area, caller.role, caller.grantedModules);
  const canWrite = ops.has("create") || ops.has("update");

  const restricted = new Set<string>(IDENTITY_FIELDS);

  if (!canWrite) {
    // No write authority: every known field of the area is restricted.
    for (const group of [CLINICAL_FIELDS[area], FINANCIAL_FIELDS[area]]) {
      for (const f of group ?? []) restricted.add(f);
    }
    return restricted;
  }

  // Clinical content: the structural rule — non-prescriber writers never
  // submit clinical fields, module grants notwithstanding.
  if (grant.clinical && caller.role !== "doctor" && caller.role !== "super_admin") {
    for (const f of CLINICAL_FIELDS[area] ?? []) restricted.add(f);
  }

  // Financial content: requires the area's financial permission chain
  // (owner-tier admins bypass, exactly as the matrix's ownerBypass does).
  if (grant.financial) {
    const ownerTier = caller.role === "admin" || caller.role === "super_admin";
    if (!ownerTier && !holdsFinancialPermission(caller, area)) {
      for (const f of FINANCIAL_FIELDS[area] ?? []) restricted.add(f);
    }
  }

  return restricted;
}

/** A refusal naming the first restricted field found in the payload. */
export type FieldDenial = { field: string };

/**
 * Check a write payload's TOP-LEVEL keys against the caller's restricted
 * fields. Returns the denial (naming the field) or null when clean. Deeply
 * nested writes (e.g. prescription item arrays) pass the nested object here
 * from the route that owns that nesting.
 */
export function fieldDenial(
  payload: Record<string, unknown> | null | undefined,
  caller: AuthzCaller,
  area: CapabilityArea
): FieldDenial | null {
  if (!payload || typeof payload !== "object") return null;
  const restricted = restrictedWriteFields(caller, area);
  for (const key of Object.keys(payload)) {
    if (restricted.has(key)) return { field: key };
  }
  return null;
}

/**
 * Compose a zod object schema with the field-level refusal: parsing fails
 * with an issue whose message is `AUTHZ_FIELD_DENIED:<field>` on the
 * restricted field's path, so the route's zod error mapping carries the
 * stable code to the client.
 */
export function zRefuseRestrictedFields<S extends z.ZodType<Record<string, unknown>>>(
  base: S,
  caller: AuthzCaller,
  area: CapabilityArea
): S {
  return base.superRefine((data, ctx) => {
    const denial = fieldDenial(data as Record<string, unknown>, caller, area);
    if (denial) {
      ctx.addIssue({
        code: "custom",
        path: [denial.field],
        message: `AUTHZ_FIELD_DENIED:${denial.field}`,
      });
    }
  }) as S;
}
