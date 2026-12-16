import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { and, eq } from "drizzle-orm";

import { withCleanFixtures } from "../../../tests/helpers/db";
import { makeUser } from "../../../tests/helpers/fixtures";
import { callerForRole } from "../../../tests/helpers/authz-callers";
import { db } from "../../../lib/db";
import { appointments, caregiverGrants, recordShareGrants } from "../../../lib/db/schema";
import { resolveObject } from "../../authz/objects";
import { hasActiveShareGrant } from "../../authz/authorize";

/**
 * Grant lifecycle (specs/tenant-isolation; change tasks 3.1/3.2): the
 * management semantics behind the /api/mobile/patient/caregivers and
 * /api/mobile/record-shares endpoints — immediate revocation, pending
 * consent, expiring windows — plus source pins that the endpoints
 * themselves are patient/doctor-gated.
 *
 * Caller contexts come from the REAL harness (tests/helpers/authz-callers):
 * `buildCaller` loads caregiver grants from the DB, so a revocation written
 * by the DELETE primitive is visible to the very next decision — the
 * immediacy the spec requires, tested end-to-end.
 */

const here = dirname(fileURLToPath(import.meta.url));
const appApi = join(here, "..", "..", "..", "app", "api");

test("a caregiver grant's category edge opens exactly the granted families and revocation is immediate", async () => {
  await withCleanFixtures(async () => {
    const patient = await makeUser({ role: "patient" });
    const doctorUser = await makeUser({ role: "doctor" });
    const caregiver = await makeUser({ role: "patient" });
    const [appt] = await db
      .insert(appointments)
      .values({
        doctorId: doctorUser,
        patientId: patient,
        date: new Date().toISOString().slice(0, 10),
        time: "10:00",
      })
      .$returningId();
    const appointmentId = Number(appt.id);

    // The grant recorded (as the POST endpoint writes it)…
    await db.insert(caregiverGrants).values({
      guardianUserId: caregiver,
      patientUserId: patient,
      categories: ["appointments"],
    });

    // …the decision honors it immediately (buildCaller reads the DB).
    const granted = await resolveObject(
      await callerForRole(caregiver, "patient"),
      "appointment",
      appointmentId
    );
    assert.equal(granted?.accessible, true);
    assert.equal(granted?.viaGrant, "caregiver");

    // Revocation (the DELETE primitive) takes effect on the NEXT decision.
    await db
      .update(caregiverGrants)
      .set({ status: "revoked", revokedAt: new Date() })
      .where(
        and(eq(caregiverGrants.guardianUserId, caregiver), eq(caregiverGrants.patientUserId, patient))
      );
    const afterRevocation = await resolveObject(
      await callerForRole(caregiver, "patient"),
      "appointment",
      appointmentId
    );
    assert.equal(afterRevocation?.accessible, false, "revocation is immediate");
  });
});

test("a share request is INERT until consent; consent activates; expiry kills it", async () => {
  await withCleanFixtures(async () => {
    const patient = await makeUser({ role: "patient" });
    const originDoctor = await makeUser({ role: "doctor" });
    const receivingDoctor = await makeUser({ role: "doctor" });

    // The POST primitive writes a PENDING_CONSENT grant.
    const [grant] = await db
      .insert(recordShareGrants)
      .values({
        originDoctorId: originDoctor,
        receivingDoctorId: receivingDoctor,
        patientUserId: patient,
        categories: ["appointments"],
        basis: "consent",
        status: "pending_consent",
        validUntil: new Date(Date.now() + 3600_000),
      })
      .$returningId();
    const grantId = Number(grant.id);

    // Pending: inert — the object layer refuses through it.
    assert.equal(await hasActiveShareGrant(receivingDoctor, patient), false);

    // The patient consents (the PATCH primitive) → active.
    await db.update(recordShareGrants).set({ status: "active" }).where(eq(recordShareGrants.id, grantId));
    assert.equal(await hasActiveShareGrant(receivingDoctor, patient), true);

    // The window passes → inert again (validity is in the WHERE clause).
    await db
      .update(recordShareGrants)
      .set({ validUntil: new Date(Date.now() - 1000) })
      .where(eq(recordShareGrants.id, grantId));
    assert.equal(await hasActiveShareGrant(receivingDoctor, patient), false, "an expired share is dead");

    // A different doctor's share of the same patient: never matched.
    const otherDoctor = await makeUser({ role: "doctor" });
    assert.equal(await hasActiveShareGrant(otherDoctor, patient), false);
  });
});

test("the grant management endpoints are gated: patients manage caregivers; doctors request shares", () => {
  const caregiversSource = readFileSync(
    join(appApi, "mobile", "patient", "caregivers", "route.ts"),
    "utf8"
  );
  assert.ok(
    caregiversSource.includes('user.role !== "patient"'),
    "caregiver grant management is patient self-service"
  );
  assert.ok(
    caregiversSource.includes('authorizeFloor(user, "patients", "read")'),
    "the surface still consults the engine floor"
  );

  const sharesSource = readFileSync(join(appApi, "mobile", "record-shares", "route.ts"), "utf8");
  const postBlock = sharesSource.slice(sharesSource.indexOf("export const POST"));
  assert.ok(
    postBlock.includes('user.role !== "doctor"'),
    "share REQUESTS are a treating-doctor authority"
  );
  const patchBlock = sharesSource.slice(sharesSource.indexOf("export const PATCH"));
  assert.ok(
    patchBlock.includes('user.role !== "patient"'),
    "share CONSENT decisions belong to the patient alone"
  );
  // The revoke/list scopes are per-party: another party's grant answers 404.
  assert.ok(
    sharesSource.includes("eq(recordShareGrants.patientUserId, user.id)") &&
      sharesSource.includes("eq(recordShareGrants.receivingDoctorId, user.id)"),
    "grant rows are addressed through the caller's own party scope"
  );
});

test("non-grantable categories are structurally refused by the object layer", () => {
  // entityCategory returns null for identity/emergency/financial objects —
  // a caregiver grant can never open them (specs/tenant-isolation).
  const source = readFileSync(join(here, "..", "objects.ts"), "utf8");
  assert.ok(
    /case "patient":\n    case "sos-case":\n    case "document":\n      return null;/.test(source),
    "identity, emergency and financial objects must stay non-grantable"
  );
});
