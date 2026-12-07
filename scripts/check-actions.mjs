// Runnable check: every exported server action begins with an authorization
// guard. The route maps and layouts are checked by check-permissions.mjs; this
// closes the same gap for app/**/actions.ts, where a single unguarded exported
// function is a remotely callable endpoint (the V1 critical from
// AUDIT_2026-11-09.md was exactly such an action).
//
// Heuristic, intentionally: each exported `async function` in an actions file
// must MENTION one of the known guard identifiers within its body. This is a
// tripwire, not a type system — a new guard helper must be added to GUARDS.
//
//   node scripts/check-actions.mjs
//
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** Guard identifiers that constitute authorization. `getCurrentUser` counts
 *  only because every flagged file that uses it pairs it with an explicit
 *  role/ownership check — a naked export is still caught. Extend when a new
 *  guard helper is introduced — the check fails loudly on an unknown name so
 *  the extension is deliberate. */
const GUARDS = [
  "requireRole",
  "requireApiRole",
  "requireAdmin",
  "requireAdminPermission",
  "requireDoctorPermission",
  "requireWriteScope",
  "requirePatient",
  "requireSuperAdmin",
  "requireChatView",
  "requireChatSend",
  "getBusinessScope",
  "getCurrentUser",
  // File-local session/doctor resolvers in panel actions files — each reads
  // the session and returns null/redirects when unauthenticated.
  "getDoctorId",
];

/** Public-by-design action surfaces — they authenticate by other means
 *  (rate limits, tokens, signed slugs) and MUST NOT hold a session guard:
 *  each entry carries its justification. */
const EXEMPT_FILES = new Set([
  // Pre-auth identity flows: the caller cannot have a session yet. Each one
  // self-validates (zod schemas, OTP/token rows, rate limiting).
  "app/(auth)/forgot-password/actions.ts",
  "app/(auth)/login/actions.ts",
  "app/(auth)/reset-password/actions.ts",
  "app/(auth)/signup/actions.ts",
  // Public marketing/consent surfaces: lead capture, token/slug-scoped
  // consent response, visitor plan quote, public business registration
  // (approval later mints accounts), each rate-limited and validated.
  "app/(marketing)/contact/actions.ts",
  "app/(marketing)/my-consent/[slug]/actions.ts",
  "app/(marketing)/pricing/actions.ts",
  "app/(marketing)/register-business/actions.ts",
  // Vendor report upload is authorized by the single-use booking token in
  // the URL, not a session (vendors have no panel login).
  "app/vendor/upload-test/[token]/actions.ts",
]);

function* walk(dir) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const s = statSync(p);
    if (s.isDirectory()) yield* walk(p);
    else if (entry === "actions.ts") yield p;
  }
}

/** Extract exported async function names and a body WINDOW: from the
 *  declaration to the next top-level `export` (or EOF). Brace-matching is
 *  unreliable here because return types contain braces (`Promise<{…}>`); a
 *  window is robust and generous enough for a guard-name tripwire. */
function exportedFunctions(src) {
  const out = [];
  const re = /export\s+async\s+function\s+(\w+)\s*\(/g;
  const starts = [];
  let m;
  while ((m = re.exec(src)) !== null) starts.push({ name: m[1], at: m.index });
  for (let k = 0; k < starts.length; k++) {
    const end = k + 1 < starts.length ? starts[k + 1].at : src.length;
    out.push({ name: starts[k].name, body: src.slice(starts[k].at, end) });
  }
  return out;
}

let files = 0, functions = 0, failures = [];
for (const file of walk(join(ROOT, "app"))) {
  files++;
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  if (EXEMPT_FILES.has(rel)) continue;
  const src = readFileSync(file, "utf8");
  for (const fn of exportedFunctions(src)) {
    functions++;
    const guarded = GUARDS.some((g) => fn.body.includes(g));
    if (!guarded) {
      failures.push(`${rel}: export async function ${fn.name}() has no authorization guard`);
    }
  }
}

if (failures.length > 0) {
  console.error(`check-actions: ${failures.length} unguarded action(s):`);
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log(`check-actions: ${functions} exported actions in ${files} files, all guarded`);
