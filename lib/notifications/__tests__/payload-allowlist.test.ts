import "dotenv/config";

import { test } from "node:test";
import assert from "node:assert/strict";

import { sanitizePushPayload } from "../payload-allowlist";
import { sosAnnouncementPushPayload } from "../../dispatch/hub";

/**
 * Notification payload allowlist (specs/sensitive-data-hygiene): payloads
 * carry only what the recipient needs to act; a regression that introduces
 * an undeclared or sensitive-named field fails CI.
 */

test("declared fields survive sanitization", () => {
  const out = sanitizePushPayload({
    title: "Appointment updated",
    body: "Tap to view the details.",
    url: "/patient/appointments",
    tag: "appt",
    kind: "appt:update",
    requestId: 9,
    critical: false,
  });
  assert.equal(out.title, "Appointment updated");
  assert.equal(out.body, "Tap to view the details.");
  assert.equal(out.url, "/patient/appointments");
  assert.equal(out.tag, "appt");
  assert.equal(out.kind, "appt:update");
  assert.equal(out.requestId, 9);
});

test("undeclared fields are dropped before they reach a provider", () => {
  const out = sanitizePushPayload({
    title: "t",
    body: "b",
    // A builder's mistake: piggy-backing clinical detail on the payload.
    complaint: "chest pain",
    diagnosis: "suspected MI",
  } as never);
  assert.equal((out as Record<string, unknown>).complaint, undefined);
  assert.equal((out as Record<string, unknown>).diagnosis, undefined);
});

test("sensitive-NAMED keys are dropped even when a builder invents them", () => {
  const out = sanitizePushPayload({
    title: "t",
    body: "b",
    arrivalCode: "AB12",
    otpValue: "123456",
  } as never);
  assert.equal((out as Record<string, unknown>).arrivalCode, undefined);
  assert.equal((out as Record<string, unknown>).otpValue, undefined);
});

test("visible text is bounded to lock-screen size", () => {
  const out = sanitizePushPayload({ title: "x".repeat(500), body: "y".repeat(500) });
  assert.ok(out.title.length <= 80);
  assert.ok(out.body.length <= 160);
});

test("the SOS announcement payload names no patient and no complaint", () => {
  const payload = sosAnnouncementPushPayload({
    requestId: 1,
    distanceKm: 2.4,
    complaint: "severe bleeding",
    patient: "A. Patient",
  });
  assert.ok(!payload.body.includes("A. Patient"));
  assert.ok(!payload.body.includes("severe bleeding"));
});
