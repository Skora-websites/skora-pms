// Cross-platform test runner (the npm script's quoted glob is NOT expanded
// by Node 20's --test on Linux CI — it only worked by accident locally).
//
//   node scripts/run-tests.mjs [extra args...]   # e.g. -- --watch
//
import { execSync, spawnSync } from "node:child_process";
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";

const ROOT = process.cwd();

function* walk(dir) {
  let entries;
  try {
    entries = readdirSync(dir);
  } catch {
    return;
  }
  for (const entry of entries) {
    const p = join(dir, entry);
    let s;
    try {
      s = statSync(p);
    } catch {
      continue; // broken symlink / racing build dir — skip
    }
    if (s.isDirectory()) {
      if (entry === "node_modules" || entry === ".next" || entry === ".local-scratch") continue;
      yield* walk(p);
    } else if (entry.endsWith(".test.ts") && /(^|[/\\])__tests__([/\\]|$)/.test(p)) {
      yield p;
    }
  }
}

const testFiles = [...walk(ROOT)];
if (testFiles.length === 0) {
  console.error("run-tests: no *.test.ts files under __tests__ directories found");
  process.exit(1);
}
console.log(`run-tests: ${testFiles.length} test files`);

// Invoke tsx's CLI directly through Node — NO shell. A shell join splits the
// file list at spaces in the project path ("D:\skorasoft sites\...").
const require_ = createRequire(import.meta.url);
// "tsx/dist/cli.mjs" is not in the package's exports map — resolve the
// package root, then join the on-disk path.
const tsxCli = join(require_.resolve("tsx/package.json"), "..", "dist", "cli.mjs");

const passthrough = process.argv.slice(2);
const args = [
  "--test",
  "--conditions", "react-server",
  "--test-force-exit",
  "--test-concurrency", "1",
  ...passthrough,
  ...testFiles,
];

const res = spawnSync(process.execPath, [tsxCli, ...args], {
  stdio: "inherit",
  env: process.env,
});
process.exit(res.status ?? 1);
