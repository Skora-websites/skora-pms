import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { withCleanFixtures } from "../../../tests/helpers/db";
import {
  addClinicMember,
  makeAppointment,
  makeClinic,
  makePatient,
  makeUser,
} from "../../../tests/helpers/fixtures";
import { and } from "drizzle-orm";
import { db } from "../../../lib/db";
import { appointments } from "../../../lib/db/schema";

import { practiceDoctorFilter, patientScopeFilter, scopeHasReach } from "../../authz/scope";
import type { AuthzCaller } from "../../authz/authorize";

/**
 * The scope builders (specs/authz-enforcement-coverage — scope filtering in
 * the query itself; change task 1.2): the caller's server-resolved scope
 * becomes the WHERE fragments, fail-closed when scope is absent or empty,
 * and patient-tier filtering covers self + caregiver-granted pairs only.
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

test("practiceDoctorFilter narrows the query to the caller's practice doctors", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const member = await makeUser({ role: "doctor" });
    const foreign = await makeUser({ role: "doctor" });
    const clinicId = await makeClinic(owner);
    await addClinicMember(clinicId, member);
    const patientId = await makePatient(owner);

    const own = await makeAppointment({ doctorId: owner, patientId });
    const peers = await makeAppointment({ doctorId: member, patientId });
    await makeAppointment({ doctorId: foreign, patientId });

    const caller_ = caller({ userId: owner, practiceDoctorIds: [owner, member] });
    const rows = await db
      .select({ id: appointments.id })
      .from(appointments)
      .where(and(...practiceDoctorFilter(caller_, appointments.doctorId)));
    const ids = rows.map((r) => r.id).sort((a, b) => a - b);
    assert.deepEqual(ids, [own, peers].sort((a, b) => a - b));
  });
});

test("an empty or missing staff scope is fail-closed, never unscoped", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const patientId = await makePatient(owner);
    await makeAppointment({ doctorId: owner, patientId });

    for (const c of [
      caller({ practiceDoctorIds: [] }),
      caller({ practiceDoctorIds: null, businessScope: null }),
      caller({ businessScope: { businessIds: [], clinicIds: [], doctorIds: [] } }),
    ]) {
      const rows = await db
        .select({ id: appointments.id })
        .from(appointments)
        .where(and(...practiceDoctorFilter(c, appointments.doctorId)));
      assert.deepEqual(rows, [], "no scope → no rows");
    }
  });
});

test("business-scope doctors take precedence over the practice set for admin-tier callers", async () => {
  await withCleanFixtures(async () => {
    const owner = await makeUser({ role: "doctor" });
    const other = await makeUser({ role: "doctor" });
    const patientId = await makePatient(owner);
    const own = await makeAppointment({ doctorId: owner, patientId });
    await makeAppointment({ doctorId: other, patientId });

    const c = caller({
      role: "manager",
      practiceDoctorIds: [other], // stale/irrelevant — businessScope wins
      businessScope: { businessIds: [1], clinicIds: [1], doctorIds: [owner] },
    });
    const rows = await db
      .select({ id: appointments.id })
      .from(appointments)
      .where(and(...practiceDoctorFilter(c, appointments.doctorId)));
    assert.deepEqual(rows.map((r) => r.id), [own]);
  });
});

test("patientScopeFilter covers the caller's own id plus caregiver-granted patients only", async () => {
  await withCleanFixtures(async () => {
    const guardian = await makeUser({ role: "patient" });
    const ownPatient = await makeUser({ role: "patient" });
    const grantedPatient = await makeUser({ role: "patient" });
    const stranger = await makeUser({ role: "patient" });
    const doctor = await makeUser({ role: "doctor" });

    for (const p of [ownPatient, grantedPatient, stranger]) {
      await makeAppointment({ doctorId: doctor, patientId: p });
    }

    const grants = new Map<number, Set<string>>([[grantedPatient, new Set(["appointments"])]]);
    const c = caller({
      userId: ownPatient,
      role: "patient",
      practiceDoctorIds: null,
      caregiverGrants: grants,
    });
    const rows = await db
      .select({ patientId: appointments.patientId })
      .from(appointments)
      .where(and(...patientScopeFilter(c, appointments.patientId)));
    const seen = new Set(rows.map((r) => r.patientId));
    assert.ok(seen.has(ownPatient));
    assert.ok(seen.has(grantedPatient));
    assert.ok(!seen.has(stranger), "a granted pair never opens another patient");
  });
});

test("patientScopeFilter is fail-closed for every non-patient role", async () => {
  await withCleanFixtures(async () => {
    const doctor = await makeUser({ role: "doctor" });
    const patientId = await makePatient(doctor);
    await makeAppointment({ doctorId: doctor, patientId });

    for (const role of ["doctor", "receptionist", "manager", "admin"] as const) {
      const rows = await db
        .select({ id: appointments.id })
        .from(appointments)
        .where(and(...patientScopeFilter(caller({ role }), appointments.patientId)));
      assert.deepEqual(rows, [], `${role} cannot use a patient-id filter alone`);
    }
  });
});

test("scopeHasReach: super_admin and patients pass; staff need a populated scope", () => {
  assert.equal(scopeHasReach(caller({ role: "super_admin" })), true);
  assert.equal(scopeHasReach(caller({ role: "patient" })), true);
  assert.equal(scopeHasReach(caller({ practiceDoctorIds: [7] })), true);
  assert.equal(scopeHasReach(caller({ practiceDoctorIds: [] })), false);
  assert.equal(
    scopeHasReach(
      caller({
        businessScope: { businessIds: [2], clinicIds: [], doctorIds: [] },
      })
    ),
    true
  );
  assert.equal(scopeHasReach(caller({ practiceDoctorIds: null, businessScope: null })), false);
});
