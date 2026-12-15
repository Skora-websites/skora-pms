import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

/**
 * The validation seam's adoption gate (specs/api-platform — request
 * validation at one seam; change task 2.2).
 *
 * Every route migrated to the seam must parse its body through
 * `parseBody`/`parseQuery` — the one place that turns an invalid body into
 * the uniform `VALIDATION_FAILED` 400 envelope — and must not hand-roll its
 * own `request.json()` + ad-hoc error dance. (The uniform-400 envelope
 * itself is proven at the seam and kernel unit level; a route-level test
 * cannot reach the parse behind the auth guard without a full session
 * fixture, so this pins the per-route adoption instead.)
 */

const here = dirname(fileURLToPath(import.meta.url));

/** route file → the seam import it must contain. */
const MIGRATED: Record<string, string> = {
  "patient/sos/trigger/route.ts": "sosTriggerSchema",
  "doctor/sos/location/route.ts": "sosLocationSchema",
  "doctor/sos/[id]/verify-otp/route.ts": "sosOtpSchema",
  "patient/appointments/route.ts": "patientBookingSchema",
  "patient/notifications/route.ts": "parseBody",
  "doctor/notifications/route.ts": "parseBody",
  "session/route.ts": "parseBody",
};

for (const [route, marker] of Object.entries(MIGRATED)) {
  test(`${route} validates its body through the shared seam`, () => {
    const source = readFileSync(join(here, "..", route), "utf8");
    assert.ok(
      source.includes('from "@/lib/api/validate"'),
      `${route} must import the validation seam`
    );
    assert.ok(source.includes(marker), `${route} must use its declared schema (${marker})`);
    assert.ok(
      !source.includes("request.json()") && !source.includes("req.json()"),
      `${route} must not hand-roll body reading alongside the seam`
    );
  });
}
