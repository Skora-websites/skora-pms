#!/usr/bin/env node
/**
 * Copies the dependency-free shared API contract to the mobile app so both
 * clients compile against the SAME type definitions.
 *
 *   npm run sync:contracts
 *
 * Source of truth: packages/api-contracts/index.ts (web repo).
 * Destination:     skora-mobile/src/api-contracts.ts
 *
 * Set MOBILE_DIR when the mobile repo lives somewhere else:
 *   MOBILE_DIR="C:/skora-mobile" npm run sync:contracts
 */
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, "..");
const source = join(webRoot, "packages", "api-contracts", "index.ts");

const candidates = [
  process.env.MOBILE_DIR,
  join(webRoot, "..", "skora-mobile"),
  "C:/skora-mobile",
].filter(Boolean);

let dest = null;
for (const dir of candidates) {
  const candidate = resolve(dir, "src", "api-contracts.ts");
  if (existsSync(dirname(candidate))) {
    dest = candidate;
    break;
  }
}
if (!dest) {
  console.error(
    `[sync:contracts] Could not locate the skora-mobile checkout. Set MOBILE_DIR to its path and retry.`
  );
  process.exit(1);
}

try {
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(source, dest);
  console.log(`[sync:contracts] ${source} -> ${dest}`);
} catch (err) {
  console.error(`[sync:contracts] FAILED (${err.message}).`);
  process.exit(1);
}
