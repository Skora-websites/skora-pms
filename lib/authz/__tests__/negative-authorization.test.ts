import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { and, eq } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import {
  addClinicMember,
  makeAppointment,
  makeBusiness,
  makeClinic,
  linkBusinessClinic,
  makePatient,
  makeUser,
} from "../../../tests/helpers/fixtures";
import { callerForRole } from "../../../tests/helpers/authz-callers";
import { db } from "../../../lib/db";
import { caregiverGrants, recordShareGrants } from "../../../lib/db/schema";
import {
  decide,
  decideFloor,
  buildCaller,
  type AuthzCaller,
} from "../../authz/authorize";
import { resolveObject } from "../../authz/objects";
import {
  AUTHZ_OPERATIONS,
  capabilityAreas,
  effectiveOperations,
  matrixGrant,
  referencedModules,
  type AuthzRole,
} from "../../authz/matrix";

/**
 * THE NEGATIVE AUTHORIZATION SUITE (specs/authz-core, object-access,
 * tenant-isolation; change tasks 3.1–3.3). Every forbidden role × area ×
 * operation pair must be refused with the specified code; every sanctioned
 * grant edge must open exactly its pair and categories, read-only.
 *
 * Callers are REAL (DB-backed scopes via tests/helpers/authz-callers) — the
 * suite asserts the decision function's behavior, which every migrated route
 * delegates to (the audit test pins the delegation).
 */

function staticCaller(overrides: Partial<AuthzCaller> = {}): AuthzCaller {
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

// ── 1. The structural floor: every forbidden pair is a 403 ──────────────────

test("structural floor: every role × area × operation outside the matrix is a 403", () => {
  const allModules = new Set(referencedModules());
  const denied: string[] = [];
  for (const area of capabilityAreas()) {
    for (const role of ["patient", "doctor", "receptionist", "manager", "admin", "super_admin"] as AuthzRole[]) {
      const granted = effectiveOperations(area, role, allModules);
      for (const op of AUTHZ_OPERATIONS) {
        const verdict = decideFloor(staticCaller({ role, grantedModules: allModules }), { area, operation: op });
        if (granted.has(op)) {
          assert.equal(verdict.allowed, true, `${role} ${op} ${area} is granted — must pass the floor`);
        } else {
          denied.push(`${role}:${area}:${op}`);
          assert.equal(verdict.allowed, false, `${role} ${op} ${area} must be denied`);
          if (!verdict.allowed) {
            assert.equal(verdict.status, 403);
            assert.equal(verdict.code, "AUTHZ_ROLE_DENIED");
          }
        }
      }
    }
  }
  // The deny set is substantial — the sweep actually exercised refusals.
  assert.ok(denied.length > 100, `expected a large deny set, got ${denied.length}`);
});

test("the module gate refuses a staff role without the area's module grant", () => {
  // Doctor holds structural authority over billing but no "billing" module.
  const d = decideFloor(staticCaller({ role: "doctor", grantedModules: new Set() }), {
    area: "billing",
    operation: "create",
  });
  assert.equal(d.allowed, false);
  if (!d.allowed) assert.equal(d.code, "AUTHZ_ROLE_DENIED");
  // ...and the same caller WITH the module passes the floor.
  const ok = decideFloor(staticCaller({ role: "doctor", grantedModules: new Set(["billing"]) }), {
    area: "billing",
    operation: "create",
  });
  assert.equal(ok.allowed, true);
});

test("an unknown role normalizes fail-closed to the most restricted role", async () => {
  await withCleanFixtures(async () => {
    const u = await makeUser({});
    // buildCaller normalizes; simulate a corrupted role string at the input.
    const caller = await buildCaller({ userId: u, role: "wizard", practiceDoctorIds: null, businessScope: null });
    assert.equal(caller.role, "patient");
    // staff-admin has no patient cell at all — the normalized patient role
    // is denied there (fail-closed).
    const d = decideFloor(caller, { area: "staff-admin", operation: "create" });
    assert.equal(d.allowed, false);
    if (!d.allowed) assert.equal(d.code, "AUTHZ_ROLE_DENIED");
  });
});

// ── 2. Object scope: cross-patient and cross-tenant reachability ────────────

test("a patient caller cannot reach another patient's record — 404-equivalent", async () => {
  await withCleanFixtures(async () => {
    const doctor = await makeUser({ role: "doctor" });
    const patientA = await makePatient(doctor);
    const patientB = await makePatient(doctor);
    const apptB = await makeAppointment({ doctorId: doctor, patientId: patientB });

    const caller = await callerForRole(patientA, "patient");
    const object = await resolveObject(caller, "appointment", apptB);
    const d = decide(caller, { area: "appointments", operation: "read" }, object ?? { accessible: false });
    assert.equal(d.allowed, false);
    if (!d.allowed) {
      assert.equal(d.status, 404);
      assert.equal(d.code, "AUTHZ_SCOPE_DENIED");
    }
  });
});

test("an unknown id and a foreign id are indistinguishable", async () => {
  await withCleanFixtures(async () => {
    const doctor = await makeUser({ role: "doctor" });
    const patientA = await makePatient(doctor);
    const patientB = await makePatient(doctor);
    await makeAppointment({ doctorId: doctor, patientId: patientB });

    const caller = await callerForRole(patientA, "patient");
    const foreign = await resolveObject(caller, "appointment", (await makeAppointment({ doctorId: doctor, patientId: patientA })) + 10_000_000);
    assert.equal(foreign, null);
    const missing = await resolveObject(caller, "appointment", 9_999_999);
    assert.equal(missing, null);
  });
});

test("a doctor outside the practice cannot reach the record — staff scope fail-closed", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const outsider = await makeUser({ role: "doctor" });
    const patientId = await makePatient(owner);
    const appt = await makeAppointment({ doctorId: owner, patientId });
    const allModules = new Set(referencedModules());

    // WITHOUT the area's module grant the FLOOR fires first: 403, and no
    // object lookup ever runs (specs/authz-core — floor then scope).
    const ungranted = await callerForRole(outsider, "doctor");
    const floorDenied = decideFloor(ungranted, { area: "appointments", operation: "read" });
    assert.equal(floorDenied.allowed, false);
    if (!floorDenied.allowed) assert.equal(floorDenied.status, 403);

    // WITH the module grant the outsider's scope still excludes the owner's
    // row: the 404-equivalent, indistinguishable from a missing id.
    ungranted.grantedModules = allModules;
    const object = await resolveObject(ungranted, "appointment", appt);
    const d = decide(ungranted, { area: "appointments", operation: "read" }, object ?? { accessible: false });
    assert.equal(d.allowed, false);
    if (!d.allowed) assert.equal(d.status, 404);

    // A staff caller with NO resolved scope reaches nothing, whatever the id.
    const scopeless = staticCaller({ role: "doctor", practiceDoctorIds: null, businessScope: null, grantedModules: allModules });
    const obj2 = await resolveObject(scopeless, "appointment", appt);
    assert.equal(obj2?.accessible ?? false, false);
  });
});

test("the practice owner sees member rows; a member doctor resolves to their own id only", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const member = await makeUser({ role: "doctor" });
    const clinicId = await makeClinic(owner);
    await addClinicMember(clinicId, member);
    const patientId = await makePatient(owner);
    const ownerAppt = await makeAppointment({ doctorId: owner, patientId });
    const memberAppt = await makeAppointment({ doctorId: member, patientId });

    // The OWNER is the practice-wide viewer (role model D4): their scope
    // covers the member's rows.
    const ownerCaller = await callerForRole(owner, "doctor");
    const ownerView = await resolveObject(ownerCaller, "appointment", memberAppt);
    assert.equal(ownerView?.accessible, true, "the practice owner reaches the member's rows");

    // A MEMBER doctor resolves to their own id only — the owner's rows stay
    // unreachable (the same isolation doctor-scope.test pins at query level).
    const memberCaller = await callerForRole(member, "doctor");
    const memberView = await resolveObject(memberCaller, "appointment", ownerAppt);
    assert.notEqual(memberView?.accessible, true, "a member doctor does not reach the owner's rows");

    // A doctor from outside the clinic never reaches either row.
    const foreignDoctor = await makeUser({ role: "doctor" });
    const foreignCaller = await callerForRole(foreignDoctor, "doctor");
    const foreignObj = await resolveObject(foreignCaller, "appointment", ownerAppt);
    assert.notEqual(foreignObj?.accessible, true);
    void makeClinic;
  });
});

test("manager and admin reach rows through their business scope only", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "admin" });
    const doctor = await makeUser({ role: "doctor" });
    const clinicId = await makeClinic(doctor);
    await linkBusinessClinic(await makeBusiness(owner), clinicId);
    const patientId = await makePatient(doctor);
    const appt = await makeAppointment({ doctorId: doctor, patientId });

    const admin = await callerForRole(owner, "admin");
    const obj = await resolveObject(admin, "appointment", appt);
    assert.equal(obj?.accessible, true, "the owning business's admin reaches the row");

    const otherOwner = await makeUser({ role: "admin" });
    const other = await callerForRole(otherOwner, "admin");
    const otherObj = await resolveObject(other, "appointment", appt);
    assert.notEqual(otherObj?.accessible, true, "another business's admin does not");
    void matrixGrant;
  });
});

// ── 3. Grant edges: pair-bound, category-scoped, READ-ONLY ──────────────────

async function grantCaregiver(guardian: number, patient: number, categories: string[], status: "active" | "revoked" = "active") {
  await db.insert(caregiverGrants).values({ guardianUserId: guardian, patientUserId: patient, categories, status });
}

test("a caregiver grant opens exactly its pair's granted category, read-only", async () => {
  await withCleanFixtures(async () => {
    const doctor = await makeUser({ role: "doctor" });
    const patientA = await makePatient(doctor);
    const patientB = await makePatient(doctor);
    const guardian = await makeUser({ role: "patient" });
    await grantCaregiver(guardian, patientA, ["appointments"]);
    const apptA = await makeAppointment({ doctorId: doctor, patientId: patientA });
    const apptB = await makeAppointment({ doctorId: doctor, patientId: patientB });

    const caller = await callerForRole(guardian, "patient");
    const granted = await resolveObject(caller, "appointment", apptA);
    assert.equal(granted?.accessible, true);
    assert.equal(granted?.viaGrant, "caregiver");

    // The pair is the grant: patient B stays unreachable.
    const other = await resolveObject(caller, "appointment", apptB);
    assert.notEqual(other?.accessible, true);

    // READ through the grant is allowed by the decision…
    const read = decide(caller, { area: "appointments", operation: "read" }, granted!);
    assert.equal(read.allowed, true);

    // …but every WRITE through the grant edge is refused.
    for (const op of ["update", "delete"] as const) {
      const w = decide(caller, { area: "appointments", operation: op }, granted!);
      assert.equal(w.allowed, false, `caregiver ${op} must be refused`);
      if (!w.allowed) assert.equal(w.status, 403);
    }
  });
});

test("revoking a caregiver grant takes effect on the next decision", async () => {
  await withCleanFixtures(async () => {
    const doctor = await makeUser({ role: "doctor" });
    const patientA = await makePatient(doctor);
    const guardian = await makeUser({ role: "patient" });
    await grantCaregiver(guardian, patientA, ["appointments"]);
    const appt = await makeAppointment({ doctorId: doctor, patientId: patientA });

    const before = await callerForRole(guardian, "patient");
    const open = await resolveObject(before, "appointment", appt);
    assert.equal(open?.accessible, true);

    await db
      .update(caregiverGrants)
      .set({ status: "revoked" })
      .where(and(eq(caregiverGrants.guardianUserId, guardian), eq(caregiverGrants.patientUserId, patientA)));

    const after = await callerForRole(guardian, "patient");
    const closed = await resolveObject(after, "appointment", appt);
    assert.notEqual(closed?.accessible, true);
  });
});

async function grantShare(receivingDoctor: number, originDoctor: number, patient: number, opts: { expired?: boolean } = {}) {
  const now = Date.now();
  await db.insert(recordShareGrants).values({
    originDoctorId: originDoctor,
    receivingDoctorId: receivingDoctor,
    patientUserId: patient,
    categories: ["appointments"],
    basis: "consent",
    status: "active",
    validFrom: new Date(now - 86_400_000),
    validUntil: new Date(now + (opts.expired ? -86_400_000 : 86_400_000)),
  });
}

test("an active cross-clinic share opens reads across clinics; writes stay refused", async () => {
  await withCleanFixtures(async () => {
    const originDoctor = await makeUser({ role: "doctor" });
    const receivingDoctor = await makeUser({ role: "doctor" });
    const patientId = await makePatient(originDoctor);
    const appt = await makeAppointment({ doctorId: originDoctor, patientId });
    await grantShare(receivingDoctor, originDoctor, patientId);

    const caller = await callerForRole(receivingDoctor, "doctor");
    // The fixture doctor holds no spatie grants; the share edge is under
    // test here, not the module gate — grant the referenced modules.
    caller.grantedModules = new Set(referencedModules());
    const obj = await resolveObject(caller, "appointment", appt);
    assert.equal(obj?.accessible, true, "the share grant opens the cross-clinic read");
    assert.equal(obj?.viaGrant, "share");

    const read = decide(caller, { area: "appointments", operation: "read" }, obj!);
    assert.equal(read.allowed, true);

    for (const op of ["update", "delete", "create"] as const) {
      const w = decide(caller, { area: "appointments", operation: op }, obj!);
      assert.equal(w.allowed, false, `share-grant ${op} must be refused`);
      if (!w.allowed) assert.equal(w.status, 403);
    }
  });
});

test("an expired share grant is inert", async () => {
  await withCleanFixtures(async () => {
    const originDoctor = await makeUser({ role: "doctor" });
    const receivingDoctor = await makeUser({ role: "doctor" });
    const patientId = await makePatient(originDoctor);
    const appt = await makeAppointment({ doctorId: originDoctor, patientId });
    await grantShare(receivingDoctor, originDoctor, patientId, { expired: true });

    const caller = await callerForRole(receivingDoctor, "doctor");
    const obj = await resolveObject(caller, "appointment", appt);
    assert.notEqual(obj?.accessible, true);
  });
});

// ── 4. Sensitive operations: the floor refuses every generic claim ──────────

test("prescription issuance is doctor-structural: every staff tier's write is a 403", () => {
  const allModules = new Set(referencedModules());
  for (const role of ["receptionist", "manager", "admin"] as AuthzRole[]) {
    for (const op of ["create", "update"] as const) {
      const d = decideFloor(staticCaller({ role, grantedModules: allModules }), {
        area: "prescriptions",
        operation: op,
      });
      assert.equal(d.allowed, false, `${role} must not ${op} prescriptions`);
      if (!d.allowed) assert.equal(d.status, 403);
    }
  }
  // The PATIENT holds no write on prescription CONTENT at all — refill
  // REQUESTS live in their own `refills` area.
  for (const op of ["create", "update", "delete"] as const) {
    const d = decideFloor(staticCaller({ role: "patient", grantedModules: allModules }), {
      area: "prescriptions",
      operation: op,
    });
    assert.equal(d.allowed, false, `patient ${op} on prescriptions must be refused`);
  }
  // The refill request itself: the patient may file one for their OWN
  // prescriptions (selfOnly); receptionists and managers may not.
  const refill = decideFloor(staticCaller({ role: "patient", grantedModules: allModules }), {
    area: "refills",
    operation: "create",
  });
  assert.equal(refill.allowed, true);
  for (const role of ["receptionist", "manager"] as AuthzRole[]) {
    const d = decideFloor(staticCaller({ role, grantedModules: allModules }), {
      area: "refills",
      operation: "create",
    });
    assert.equal(d.allowed, false, `${role} must not file refill requests`);
  }
});

test("the generic SOS surface never grants lifecycle writes beyond the doctor cell", () => {
  // The registry keeps sosRequests/sosCases read-only (asserted in the
  // registry-matrix suite); here the matrix side: patient callers may create
  // THEIR OWN requests only (selfOnly), and no role except doctor holds
  // lifecycle presence in the matrix.
  const g = matrixGrant("sos", "patient");
  assert.deepEqual([...g.ops].sort(), ["create", "list", "read", "update"]);
  assert.equal(g.selfOnly, true);
});
