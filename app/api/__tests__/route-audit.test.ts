import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ROUTE_MAP, ROUTE_AUDIT_ENFORCES_MIGRATION } from "../../../lib/authz/route-map";

/**
 * The route audit (specs/authz-enforcement-coverage — an unguarded route is
 * auditable, not forgotten; design D2; change task 1.4).
 *
 * Walks every app/api route file and requires each one to be classified
 * in `lib/authz/route-map.ts`. A route absent from the map is a forgotten
 * guard and fails CI; a stale entry fails CI the other way. In report mode
 * the audit PRINTS how many `area` routes have not yet migrated onto the
 * authorization wrapper; when ROUTE_AUDIT_ENFORCES_MIGRATION flips true,
 * those routes fail CI instead.
 */

const here = dirname(fileURLToPath(import.meta.url));
const apiRoot = join(here, ".."); // app/api/__tests__ → app/api

function walk(dir: string, prefix: string, out: Map<string, string>): void {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      walk(p, `${prefix}/${name}`, out);
    } else if (name === "route.ts") {
      out.set(prefix.replace(/^\//, ""), p);
    }
  }
}

const files = new Map<string, string>();
walk(apiRoot, "", files);

test("every API route is classified in the route map", () => {
  const missing = [...files.keys()].filter((k) => !(k in ROUTE_MAP));
  assert.deepEqual(missing, [], "routes missing from ROUTE_MAP (forgotten guards)");
});

test("the route map holds no stale entries", () => {
  const stale = Object.keys(ROUTE_MAP).filter((k) => !files.has(k));
  assert.deepEqual(stale, [], "ROUTE_MAP entries without a route file");
});

test("every public entry carries a justification", () => {
  for (const [route, entry] of Object.entries(ROUTE_MAP)) {
    if (entry.kind === "public" || entry.kind === "integration") {
      assert.ok(
        entry.justification && entry.justification.length > 10,
        `${route} needs a real justification`
      );
    }
  }
});

test("every area entry names a capability area the matrix knows", async () => {
  const { capabilityAreas } = await import("../../../lib/authz/matrix");
  const known = new Set(capabilityAreas());
  for (const [route, entry] of Object.entries(ROUTE_MAP)) {
    if (entry.kind === "area") {
      assert.ok(known.has(entry.area), `${route} maps to unknown area ${entry.area}`);
    }
  }
});

test(
  "migration report: area routes reach the decision function (enforce mode fails CI)",
 async () => {
  const unmigrated: string[] = [];
  for (const [route, entry] of Object.entries(ROUTE_MAP)) {
    if (entry.kind !== "area") continue;
    const source = readFileSync(files.get(route)!, "utf8");
    const migrated =
      source.includes("lib/authz/http") ||
      source.includes("@/lib/authz") ||
      source.includes("../../authz") ||
      source.includes("../../../authz");
    if (!migrated) unmigrated.push(route);
  }
  if (ROUTE_AUDIT_ENFORCES_MIGRATION) {
    assert.deepEqual(unmigrated, [], "area routes not migrated onto the authorization wrapper");
  } else {
    // Report mode: surface the count so migration progress is visible in CI.
    console.log(`[route-audit] ${unmigrated.length} area route(s) not yet migrated onto the wrapper`);
    assert.ok(true);
  }
});
