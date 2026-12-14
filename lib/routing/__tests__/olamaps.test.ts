/**
 * Mapping tests — pin the Ola Maps → OSRM-shape translation against the
 * captured live fixture (tests/fixtures/olamaps-directions-bengaluru.json),
 * plus the defensive rules: unknown maneuvers degrade, steps without a
 * maneuver location are skipped, non-success bodies map to null.
 *
 * Run: npm run test
 */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { mapOlaDirectionsToOsrm, mapManeuver } from "../olamaps";

const fixture = JSON.parse(
  readFileSync(fileURLToPath(new URL("../../../tests/fixtures/olamaps-directions-bengaluru.json", import.meta.url)), "utf-8"),
);

test("maps the live Ola fixture onto the OSRM shape", () => {
  const mapped = mapOlaDirectionsToOsrm(fixture);
  assert.ok(mapped, "fixture maps to a payload");
  assert.equal(mapped!.code, "Ok");
  assert.equal(mapped!.routes.length, 1);

  const route = mapped!.routes[0];
  assert.ok(route.geometry.length > 50, "encoded polyline passes through");
  assert.equal(route.legs.length, 1);
  assert.equal(route.legs[0].steps.length, 17, "every fixture step with a location survives");
  // Totals are summed from the legs — Ola's route object has none.
  assert.ok(route.distance > 3000, `distance summed from legs (${route.distance})`);
  assert.ok(route.duration > 500, `duration summed from legs (${route.duration})`);
});

test("maps maneuvers and carries the human instruction", () => {
  const mapped = mapOlaDirectionsToOsrm(fixture)!;
  const steps = mapped.routes[0].legs[0].steps;
  const first = steps[0];
  assert.equal(first.maneuver.type, "depart");
  assert.equal(first.instructions, "Head southeast");
  assert.deepEqual(first.maneuver.location, [77.59471, 12.97166], "location is [lng,lat]");

  const uturn = steps.find((s) => s.instructions.startsWith("Make a U-turn"));
  assert.ok(uturn);
  assert.deepEqual({ type: uturn!.maneuver.type, modifier: uturn!.maneuver.modifier }, { type: "turn", modifier: "uturn" });

  const left = steps.find((s) => s.instructions === "Turn left onto Kasturba Road");
  assert.ok(left);
  assert.deepEqual({ type: left!.maneuver.type, modifier: left!.maneuver.modifier }, { type: "turn", modifier: "left" });
});

test("unknown maneuvers degrade to continue; compound modifiers readable", () => {
  assert.deepEqual(mapManeuver("turn-slight-right"), { type: "turn", modifier: "slight right" });
  assert.deepEqual(mapManeuver("ferry-train"), { type: "notification" });
  assert.deepEqual(mapManeuver("mysterious"), { type: "continue" });
});

test("steps without a maneuver location are skipped", () => {
  const clone = JSON.parse(JSON.stringify(fixture));
  delete clone.routes[0].legs[0].steps[3].start_location;
  const mapped = mapOlaDirectionsToOsrm(clone)!;
  assert.equal(mapped.routes[0].legs[0].steps.length, 16);
});

test("non-success and malformed bodies map to null", () => {
  assert.equal(mapOlaDirectionsToOsrm({ status: "ERROR", message: "no route" }), null);
  assert.equal(mapOlaDirectionsToOsrm({ status: "SUCCESS", routes: [] }), null);
  assert.equal(mapOlaDirectionsToOsrm(null), null);
  assert.equal(mapOlaDirectionsToOsrm("nope"), null);
  assert.equal(
    mapOlaDirectionsToOsrm({ status: "SUCCESS", routes: [{ legs: [{ steps: [{ maneuver: "depart" }] }] }] }),
    null,
    "a route with neither geometry nor mapped legs is dropped",
  );
});
