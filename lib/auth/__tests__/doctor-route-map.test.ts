/**
 * Regression guard for the live-site /doctor/follow-ups 404 (2026-12 audit).
 *
 * The live deployment 404'd the doctor's Follow-ups page while /admin/follow-ups
 * rendered fine. Local HEAD was clean — route file present, map entry present,
 * doctor role granted "follow-up" (scripts/seed.ts:237) — so the cause was a
 * stale bundle. These tests pin the two things a stale or drifted build breaks,
 * so both fail in CI instead of only on live:
 *
 *   1. The doctor-side follow-ups route stays in DOCTOR_ROUTE_PERMISSIONS. If
 *      the entry is dropped, the nav filter hides the item AND the layout guard
 *      has no module to enforce, so the path falls through unregistered.
 *   2. Every prefix in the map has a real `app/doctor/<prefix>/page.tsx`. A
 *      mapped route without a page file builds into a manifest 404 — exactly
 *      the live symptom — while the nav still links it.
 *
 * Run: npm run test
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DOCTOR_ROUTE_PERMISSIONS } from "../permissions";

// `import.meta.dirname` is undefined under the repo's CJS tsx transform (no
// "type": "module" in package.json) — resolve via the shimmed import.meta.url,
// the same pattern business-scope.test.ts uses.
const ROOT = fileURLToPath(new URL("../../..", import.meta.url));

/** `/doctor` → `app/doctor/page.tsx`; `/doctor/follow-ups` → `app/doctor/follow-ups/page.tsx`. */
function pageFileFor(prefix: string): string {
  return join(ROOT, "app", prefix, "page.tsx");
}

test("regression: the doctor's Follow-ups route is registered with its module permission", () => {
  const entry = DOCTOR_ROUTE_PERMISSIONS.find((e) => e.prefix === "/doctor/follow-ups");
  assert.ok(entry, "/doctor/follow-ups must stay in DOCTOR_ROUTE_PERMISSIONS");
  assert.equal(
    entry.perm,
    "follow-up",
    "/doctor/follow-ups must map to the follow-up module — the nav filter and the layout guard both read this map"
  );
  assert.ok(
    existsSync(pageFileFor("/doctor/follow-ups")),
    "app/doctor/follow-ups/page.tsx must exist — the admin-side page living at app/admin/follow-ups is not a substitute"
  );
});

test("every doctor route in the permission map has a real page file", () => {
  const missing = DOCTOR_ROUTE_PERMISSIONS.filter((e) => !existsSync(pageFileFor(e.prefix)));
  assert.deepEqual(
    missing,
    [],
    `mapped doctor routes without app/doctor/<prefix>/page.tsx (builds into a manifest 404 while the nav still links them): ${missing
      .map((e) => e.prefix)
      .join(", ")}`
  );
});

test("no duplicate prefixes in the doctor permission map", () => {
  const seen = new Set<string>();
  const dupes = DOCTOR_ROUTE_PERMISSIONS.filter((e) => {
    if (seen.has(e.prefix)) return true;
    seen.add(e.prefix);
    return false;
  }).map((e) => e.prefix);
  // Duplicates are harmless at runtime (first longest-prefix match wins) but
  // they rot the map's role as the single source of truth.
  assert.deepEqual(dupes, [], "duplicate prefixes blur which perm owns the path");
});
