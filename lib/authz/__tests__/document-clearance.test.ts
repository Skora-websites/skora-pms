import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Document and download clearance (specs/object-access — document and
 * financial object clearance; change task 2.1).
 *
 * Route modules cannot be imported under this runner (next/server —
 * app/api/__tests__/shule-doctors.test.ts), so the contract is pinned at the
 * source level: every download route must (1) gate on a tier guard, (2)
 * constrain its row lookup by server-resolved ownership scope, (3) never
 * accept a file path from the client, and (4) answer out-of-scope ids with
 * the not-found-equivalent. The DB-backed acceptance predicates themselves
 * are covered by the suites that own those flows (accept-transaction,
 * session-regression); these pins catch a regression to an unscoped download
 * before it ships.
 */

const here = dirname(fileURLToPath(import.meta.url));
const appApi = join(here, "..", "..", "..", "app", "api");

type Pin = {
  label: string;
  file: string;
  /** The tier guard the route must use. */
  guard: RegExp;
  /** The ownership/scope predicate the row lookup must carry. */
  scope: RegExp;
};

const PINS: Pin[] = [
  {
    label: "billing PDF download",
    file: join(appApi, "doctor", "billing", "[id]", "pdf", "route.ts"),
    // Migrated: the decision function (module gate via the matrix + object scope).
    guard: /authorizeObject\(user, "billing", "read", "bill",/,
    scope: /inArray\(billings\.doctorId,/,
  },
  {
    label: "income-expense attachment download",
    file: join(appApi, "doctor", "income-expense", "[id]", "file", "route.ts"),
    guard: /authorizeObject\(user, "ledger", "read", "document",/,
    scope: /allowedUserIds\.includes|inArray\(transactions\.userId/,
  },
  {
    label: "test-booking report download (staff side)",
    file: join(appApi, "doctor", "test-bookings", "[id]", "report", "route.ts"),
    guard: /authorizeObject\(user, "test-bookings", "read", "test-booking",/,
    scope: /inArray\(testBookings\.doctorId, doctorIds\)/,
  },
  {
    label: "patient test-report download (patient side)",
    file: join(appApi, "patient", "test-reports", "[id]", "route.ts"),
    guard: /authorizeObject\(user, "test-bookings", "read", "test-booking",/,
    scope: /eq\(testBookings\.patientId, user\.id\)/,
  },
  {
    label: "patient photo download",
    file: join(appApi, "doctor", "patients", "[id]", "photo", "route.ts"),
    // Migrated: the decision function (matrix floor + object scope); the
    // ensurePatientOfDoctor ownership predicate stays as the row lookup.
    guard: /authorizeObject\(user, "patients", "read", "patient",/,
    scope: /ensurePatientOfDoctor\(/,
  },
];

test("every download route gates on a tier guard and an ownership-scoped row lookup", () => {
  for (const pin of PINS) {
    const source = readFileSync(pin.file, "utf8");
    assert.ok(pin.guard.test(source), `${pin.label}: tier guard missing or changed`);
    assert.ok(pin.scope.test(source), `${pin.label}: ownership-scoped row lookup missing`);
  }
});

test("no download route accepts a client-supplied file path", () => {
  for (const pin of PINS) {
    const source = readFileSync(pin.file, "utf8");
    // The path must come from the DB row (a select of *FilePath), never from
    // params/search/body.
    assert.ok(
      !/(searchParams|params|body)[^\n]*file(path)?/i.test(source.replace(/uploadedFilePath: testBookings/g, "")),
      `${pin.label}: a client-supplied file path would bypass object clearance`
    );
  }
});

test("out-of-scope ids answer the not-found-equivalent on every download route", () => {
  for (const pin of PINS) {
    const source = readFileSync(pin.file, "utf8");
    assert.ok(
      source.includes("status: 404") || source.includes('new Response("Not found"'),
      `${pin.label}: out-of-scope ids must answer 404-equivalent`
    );
  }
});

test("the consent file route is the documented slug-bearer exception (TTL'd, patient-authorized)", () => {
  const source = readFileSync(join(appApi, "consents", "[slug]", "file", "route.ts"), "utf8");
  // The public surface must stay bounded: accepted-only + TTL enforcement.
  assert.ok(source.includes("CONSENT_TTL_MS"), "consent file TTL enforcement missing");
  assert.ok(/isAccepted/.test(source), "consent file must serve accepted consents only");
});
