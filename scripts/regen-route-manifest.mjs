#!/usr/bin/env node
/** Regenerate skora-mobile/scripts/backend-routes.json (the contract-audit manifest). */
import { writeFileSync, readdirSync } from "node:fs";
import { join, dirname, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url))); // skoracare_old/
const routes = [];
(function walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    if (e.isDirectory()) walk(join(dir, e.name));
    else if (e.name === "route.ts") {
      routes.push("/api/" + relative(join(root, "app", "api"), dir).split(sep).join("/"));
    }
  }
})(join(root, "app", "api"));

const manifest = [...new Set(routes)].sort();
const dest = "C:/skora-mobile/scripts/backend-routes.json";
writeFileSync(dest, JSON.stringify(manifest, null, 1) + "\n");
console.log("routes:", routes.length, "->", dest);
