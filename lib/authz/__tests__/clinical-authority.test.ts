import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { matrixGrant } from "../../authz/matrix";

/**
 * Clinical write authority (specs/sensitive-operations; change task 2.3):
 * prescriptions, EMR/clinical notes, and certificates are doctor-granted —
 * the structural matrix refuses every other tier's writes, and the surfaces
 * that carry clinical writes are pinned to their guards at the source level
 * (route modules cannot import under this runner).
 */

const here = dirname(fileURLToPath(import.meta.url));
const appApi = join(here, "..", "..", "..", "app", "api");
const appRoot = join(here, "..", "..", "..", "app");

test("the matrix structurally refuses clinical writes for every non-doctor tier", () => {
  for (const area of ["prescriptions", "clinical-notes", "certificates", "consultations"] as const) {
    for (const role of ["patient", "receptionist"] as const) {
      const g = matrixGrant(area, role);
      for (const op of ["create", "update", "delete"] as const) {
        assert.equal(
          g.ops.includes(op),
          false,
          `${role} must hold no ${op} authority on ${area}`
        );
      }
    }
    // Manager/admin read-only (the matrix cells), never write.
    for (const role of ["manager", "admin"] as const) {
      const g = matrixGrant(area, role);
      assert.deepEqual(
        g.ops.filter((op) => op !== "list" && op !== "read"),
        [],
        `${role} on ${area} must be read-only`
      );
    }
  }
});

test("the EMR submission endpoint is doctor-only", () => {
  const source = readFileSync(
    join(appApi, "mobile", "doctor", "sos", "[id]", "emr", "route.ts"),
    "utf8"
  );
  // The route reaches the decision function (matrix floor: doctor-only sos
  // writes); the dedicated dispatch flow stays authoritative underneath.
  assert.ok(
    /authorizeFloor\(\s*actor,\s*"sos",\s*"update"\s*\)/.test(source),
    "EMR writes must gate through the authorization wrapper"
  );
});

test("the mobile certificate ISSUE endpoint is doctor-only (the read stays tier-wide)", () => {
  const source = readFileSync(
    join(appApi, "mobile", "doctor", "certificates", "route.ts"),
    "utf8"
  );
  const postBlock = source.slice(source.indexOf("export async function POST"));
  assert.ok(
    /authorizeFloor\(user, "certificates", "create"\)/.test(postBlock),
    "issuing a certificate is clinical content — doctor-only via the matrix"
  );
  const getBlock = source.slice(source.indexOf("export async function GET"), source.indexOf("export async function POST"));
  assert.ok(
    /authorizeFloor\(user, "certificates", "list"\)/.test(getBlock),
    "the read surface gates through the matrix (tier cells decide)"
  );
});

test("the consultation record (prescriptions ride it) refuses receptionists structurally", () => {
  const source = readFileSync(join(appRoot, "doctor", "actions.ts"), "utf8");
  const block = source.slice(source.indexOf("export async function saveConsultation"));
  assert.ok(
    /receptionist/.test(block.slice(0, 600)),
    "saveConsultation must refuse receptionists before any write"
  );
});

test("refill decisions are doctor-only", () => {
  const source = readFileSync(join(appRoot, "doctor", "actions.ts"), "utf8");
  const block = source.slice(source.indexOf("export async function resolveRefillRequest"));
  assert.ok(
    /role !== "doctor"/.test(block.slice(0, 500)),
    "refill approve/decline is a doctor authority"
  );
});
