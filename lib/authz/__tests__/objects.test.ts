import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { db } from "../../../lib/db";
import { appointments, caregiverGrants, recordShareGrants } from "../../../lib/db/schema";
import { resolveObject, entityCategory } from "../../authz/objects";
import type { AuthzCaller } from "../../authz/authorize";

/**
 * The object layer (specs/object-access + specs/tenant-isolation; change
 * task 1.4): the caller's RELATIONSHIP to the addressed object decides
 * access — ownership, practice scope, clinic membership, caregiver grant,
 * share grant — and a foreign row is indistinguishable from a missing one.
 */

let seq = 0;
const nextId = () => `fixture-authz-${Date.now()}-${++seq}`;

function caller(overrides: Partial<AuthzCaller> = {}): AuthzCaller {
  return {
    userId: 1,
    role: "doctor",
    grantedModules: new Set(),
    practiceDoctorIds: null,
    businessScope: null,
    caregiverGrants: new Map<number, Set<string>>(),
    ...overrides,
  };
}

/** A doctor user + an appointment owned by that doctor for a patient. */
async function fixture() {
  const doctorUser = await makeUser({ role: "doctor" });
  const patient = await makeUser({ role: "patient" });
  const [appt] = await db
    .insert(appointments)
    .values({
      doctorId: doctorUser,
      patientId: patient,
      date: new Date().toISOString().slice(0, 10),
      time: "10:00",
    })
    .$returningId();
  return { doctorUser, patient, appointmentId: Number(appt.id) };
}

test("an owner doctor reads their own appointment; the same id is inert for everyone else", async () => {
  await withCleanFixtures(async () => {
    const { doctorUser, patient, appointmentId } = await fixture();

    const owner = await resolveObject(
      caller({ userId: doctorUser, practiceDoctorIds: [doctorUser] }),
      "appointment",
      appointmentId
    );
    assert.equal(owner?.accessible, true, "the owning doctor is in scope");

    // A patient who is NOT the object's patient: inert.
    const stranger = await resolveObject(
      caller({ userId: patient + 1000, role: "patient", practiceDoctorIds: null }),
      "appointment",
      appointmentId
    );
    assert.equal(stranger?.accessible, false, "foreign patient id answers the not-found-equivalent");

    // A doctor outside the practice: inert too.
    const outsider = await resolveObject(
      caller({ userId: 999999, practiceDoctorIds: [987654] }),
      "appointment",
      appointmentId
    );
    assert.equal(outsider?.accessible, false);
  });
});

test("the owning patient reads their own record; a caregiver grant opens it; nothing else does", async () => {
  await withCleanFixtures(async () => {
    const { patient, appointmentId } = await fixture();

    const self = await resolveObject(
      caller({ userId: patient, role: "patient", practiceDoctorIds: null }),
      "appointment",
      appointmentId
    );
    assert.equal(self?.accessible, true, "the owning patient reads their own record");

    // A caregiver WITH an active appointments grant reads it.
    const caregiverId = await makeUser({ role: "patient" });
    await db.insert(caregiverGrants).values({
      guardianUserId: caregiverId,
      patientUserId: patient,
      categories: ["appointments"],
    });
    const caregiver = await resolveObject(
      caller({
        userId: caregiverId,
        role: "patient",
        caregiverGrants: new Map([[patient, new Set(["appointments"])]]),
      }),
      "appointment",
      appointmentId
    );
    assert.equal(caregiver?.accessible, true);
    assert.equal(caregiver?.viaGrant, "caregiver");

    // A caregiver WITHOUT the category: inert.
    const limited = await resolveObject(
      caller({
        userId: caregiverId,
        role: "patient",
        caregiverGrants: new Map([[patient, new Set(["bills"])]]),
      }),
      "appointment",
      appointmentId
    );
    assert.equal(limited?.accessible, false, "the grant's categories bound the access");
  });
});

test("a caregiver grant is bound to its patient: another patient's record is inert", async () => {
  await withCleanFixtures(async () => {
    const { doctorUser, patient, appointmentId } = await fixture();

    // A second patient with their own appointment under the same doctor.
    const otherPatient = await makeUser({ role: "patient" });
    const [otherAppt] = await db
      .insert(appointments)
      .values({
        doctorId: doctorUser,
        patientId: otherPatient,
        date: new Date().toISOString().slice(0, 10),
        time: "11:00",
      })
      .$returningId();

    // The caregiver is granted patient A's appointments — and nothing else.
    const caregiverId = await makeUser({ role: "patient" });
    await db.insert(caregiverGrants).values({
      guardianUserId: caregiverId,
      patientUserId: patient,
      categories: ["appointments"],
    });

    // Patient A's record: readable under the grant.
    const granted = await resolveObject(
      caller({
        userId: caregiverId,
        role: "patient",
        caregiverGrants: new Map([[patient, new Set(["appointments"])]]),
      }),
      "appointment",
      appointmentId
    );
    assert.equal(granted?.accessible, true, "the granted pair reads its own grant");

    // Patient B's record with the same category: the grant does NOT carry.
    // (Pre-landing review regression: the flat category set used to unlock
    // every patient's record in the granted family.)
    const foreign = await resolveObject(
      caller({
        userId: caregiverId,
        role: "patient",
        caregiverGrants: new Map([[patient, new Set(["appointments"])]]),
      }),
      "appointment",
      Number(otherAppt.id)
    );
    assert.equal(foreign?.accessible, false, "the grant is bound to its patient");
    assert.equal(foreign?.viaGrant ?? null, null);
  });
});

test("the share-grant edge: a cross-clinic doctor with an active grant reads; without one, inert", async () => {
  await withCleanFixtures(async () => {
    const { doctorUser, patient, appointmentId } = await fixture();
    const visitingDoctor = await makeUser({ role: "doctor" });

    const withoutGrant = await resolveObject(
      caller({ userId: visitingDoctor, practiceDoctorIds: [visitingDoctor] }),
      "appointment",
      appointmentId
    );
    assert.equal(withoutGrant?.accessible, false);

    await db.insert(recordShareGrants).values({
      originDoctorId: doctorUser,
      receivingDoctorId: visitingDoctor,
      patientUserId: patient,
      categories: ["appointments"],
      basis: "consent",
      validUntil: new Date(Date.now() + 3600_000),
    });

    const withGrant = await resolveObject(
      caller({ userId: visitingDoctor, practiceDoctorIds: [visitingDoctor] }),
      "appointment",
      appointmentId
    );
    assert.equal(withGrant?.accessible, true, "the active share grant crosses the boundary");
    assert.equal(withGrant?.viaGrant, "share");

    // An EXPIRED grant is simply not matched (the window is in the WHERE).
    await db
      .update(recordShareGrants)
      .set({ validUntil: new Date(Date.now() - 1000) })
      .where(eq(recordShareGrants.receivingDoctorId, visitingDoctor));
    const expired = await resolveObject(
      caller({ userId: visitingDoctor, practiceDoctorIds: [visitingDoctor] }),
      "appointment",
      appointmentId
    );
    assert.equal(expired?.accessible, false, "the expired share grant is dead");
  });
});

test("a manager's business scope and an admin's bypass behave per the tenancy rule", async () => {
  await withCleanFixtures(async () => {
    const { doctorUser, appointmentId } = await fixture();

    const managerInScope = await resolveObject(
      caller({
        role: "manager",
        businessScope: { businessIds: [1], clinicIds: [1], doctorIds: [doctorUser] },
      }),
      "appointment",
      appointmentId
    );
    assert.equal(managerInScope?.accessible, true);

    const managerOutOfScope = await resolveObject(
      caller({
        role: "manager",
        businessScope: { businessIds: [1], clinicIds: [1], doctorIds: [888888] },
      }),
      "appointment",
      appointmentId
    );
    assert.equal(managerOutOfScope?.accessible, false);

    const superAdmin = await resolveObject(
      caller({ role: "super_admin" }),
      "appointment",
      appointmentId
    );
    assert.equal(superAdmin?.accessible, true);
  });
});

test("a nonexistent id and an out-of-scope id are indistinguishable", async () => {
  await withCleanFixtures(async () => {
    const missing = await resolveObject(caller({ practiceDoctorIds: [1] }), "appointment", 999999999);
    assert.equal(missing, null);
    const foreign = await resolveObject(caller({ practiceDoctorIds: [1] }), "appointment", 1);
    // Either null or accessible:false — never distinguishable data.
    if (foreign !== null) assert.equal(foreign.accessible, false);
  });
});

test("grant categories map entities to the grant's vocabulary", () => {
  assert.equal(entityCategory("appointment"), "appointments");
  assert.equal(entityCategory("prescription"), "prescriptions");
  assert.equal(entityCategory("bill"), "bills");
  assert.equal(entityCategory("test-booking"), "reports");
  // Identity, emergency and financial objects are NOT grantable categories.
  assert.equal(entityCategory("patient"), null);
  assert.equal(entityCategory("sos-case"), null);
  assert.equal(entityCategory("document"), null);
});

// eq import used by the expiry update above
import { eq } from "drizzle-orm";
