#!/usr/bin/env node
/**
 * Secret scanner (secrets-management spec) — fails the build when a
 * provider-credential-shaped value appears in a tracked file outside the
 * allowed server-side environment template.
 *
 * Dependency-free (same constraint as the other check-* scripts). Usage:
 *
 *   node scripts/scan-secrets.mjs [rootDir]
 *
 * Root defaults to the repo containing this script. Pass another directory
 * to scan a separate checkout (e.g. the mobile repo).
 *
 * Rules:
 * - Only TRACKED files are scanned (git ls-files); an untracked scratch file
 *   with a fake key is the developer's business, a COMMITTED one is ours.
 * - `.env.example` is allowed for empty placeholder values only — a real
 *   key pasted into the template still fails.
 * - A match whose key material is a single repeated character (AAAA…, xxxx…)
 *   is treated as an obvious test fake and allowed. Real keys carry entropy;
 *   this keeps shape-check unit tests scannable without weakening the scan.
 * - Binary/vendor/lock/openspec/openspec artifacts are skipped.
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(process.argv[2] ?? path.join(import.meta.dirname, ".."));

/** [label, regex] — every regex must carry the key material in group 1. */
const PATTERNS = [
  ["google-api-key", /\b(AIza[0-9A-Za-z_-]{30,})\b/g],
  ["openai-key", /\b(sk-[A-Za-z0-9]{20,})\b/g],
  ["expo-push-token", /\b(ExpoPushToken\[[0-9a-fA-F-]{20,}\])/g],
  [
    "generic-secret-assignment",
    /\b(?:api[_-]?key|api[_-]?secret|secret[_-]?key|client[_-]?secret|access[_-]?token)["']?\s*[:=]\s*["']([A-Za-z0-9+/_-]{16,})["']/gi,
  ],
];

const SKIP_DIR_PARTS = new Set([
  "node_modules", ".git", ".next", "dist", "build", "coverage", "openspec", ".expo", "artifacts",
]);
const SKIP_FILE_RE = /(^|\.)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|\.png|\.jpe?g|\.gif|\.webp|\.svg|\.ico|\.pdf|\.ttf|\.otf|\.woff2?|\.mp3|\.mp4|\.wav|\.db|\.sqlite)$/i; // prettier: the multi-line literal below was invalid syntax

/** Fake keys: key material is one character repeated (test fixtures). */
const isObviousFake = (material) => {
  const uniq = new Set(material);
  return uniq.size === 1;
};
/** `.env.example` placeholders: value side empty, quoted-empty, or a <set?> marker. */
const isEnvExamplePlaceholder = (line) =>
  /^\s*#?\s*[A-Za-z0-9_]+\s*=\s*(""{0,2}|''|<[^>]*>|\$\{[^}]*\})?\s*$/.test(line) ||
  /^\s*#/.test(line);

function trackedFiles(dir) {
  try {
    const out = execFileSync("git", ["ls-files", "-z"], { cwd: dir, maxBuffer: 64 * 1024 * 1024 })
      .toString()
      .split("\0")
      .filter(Boolean);
    if (out.length > 0) return out.map((f) => path.join(dir, f));
  } catch {
    // not a git checkout — fall through to a walk (still scans, no tracking filter)
  }
  const files = [];
  const walk = (d) => {
    for (const entry of fs.readdirSync(d, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIR_PARTS.has(entry.name)) walk(path.join(d, entry.name));
      } else files.push(path.join(d, entry.name));
    }
  };
  walk(dir);
  return files;
}

const findings = [];
for (const file of trackedFiles(root)) {
  if (SKIP_FILE_RE.test(path.basename(file))) continue;
  const rel = path.relative(root, file).replaceAll("\\", "/");
  if (rel.split("/").some((p) => SKIP_DIR_PARTS.has(p))) continue;
  let text;
  try {
    text = fs.readFileSync(file, "utf8");
  } catch {
    continue; // binary or unreadable — skip
  }
  if (text.includes("\u0000")) continue; // binary
  const isEnvExample = rel === ".env.example" || rel.endsWith("/.env.example");
  const lines = text.split("\n");
  for (const [label, re] of PATTERNS) {
    re.lastIndex = 0;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line)) !== null) {
        if (isEnvExample && isEnvExamplePlaceholder(line)) continue;
        if (isObviousFake(m[1])) continue;
        findings.push(`${rel}:${i + 1}: ${label}`);
      }
    }
  }
}

if (findings.length > 0) {
  console.error(`[scan-secrets] FAIL — ${findings.length} credential-shaped value(s) committed:\n`);
  for (const f of findings) console.error(`  ${f}`);
  console.error(
    "\n[scan-secrets] Provider credentials belong ONLY in the backend environment\n" +
      "[scan-secrets] (see docs/runbooks/credential-rotation.md). Test fixtures must use\n" +
      "[scan-secrets] obviously-fake values (a single repeated character)."
  );
  process.exit(1);
}
console.log(`[scan-secrets] OK — no credential-shaped values in tracked files under ${root}`);
