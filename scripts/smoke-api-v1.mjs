#!/usr/bin/env node
/**
 * End-to-end smoke test for the shared /api/v1 CRUD layer.
 *
 * Mints a real session (JWT signed with AUTH_SECRET + a sessions row — the
 * exact rows lib/auth/session.ts writes), then walks full CRUD against a
 * scratch entity (categories) plus the optimistic-concurrency and sync
 * surfaces, and cleans up after itself.
 *
 *   BASE_URL=http://localhost:3999 node scripts/smoke-api-v1.mjs
 *
 * Exits 0 when every check passes; prints FAIL lines and exits 1 otherwise.
 */
import { readFileSync } from "node:fs";
import { SignJWT } from "jose";
import mysql from "mysql2/promise";

// ── env ───────────────────────────────────────────────────────────────────
for (const line of readFileSync(".env", "utf8").split("\n")) {
  const m = line.match(/^([A-Z_]+)=(.*)$/);
  if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim().replace(/^"|"$/g, "");
}
const BASE = process.env.BASE_URL ?? "http://localhost:3999";
const SECRET = new TextEncoder().encode(process.env.AUTH_SECRET);
if (!process.env.AUTH_SECRET || !process.env.DATABASE_URL) {
  console.error("AUTH_SECRET and DATABASE_URL must be set in .env");
  process.exit(1);
}

let pass = 0;
let fail = 0;
function check(name, ok, extra = "") {
  if (ok) {
    pass++;
    console.log(`  PASS ${name}`);
  } else {
    fail++;
    console.log(`  FAIL ${name} ${extra}`);
  }
}

// ── session ───────────────────────────────────────────────────────────────
const pool = mysql.createPool(process.env.DATABASE_URL);
const [admins] = await pool.query(
  "SELECT id FROM users WHERE role IN ('admin','super_admin','super-admin') ORDER BY id LIMIT 1"
);
if (!admins.length) {
  console.error("No admin user found — seed the DB first (npm run db:seed).");
  process.exit(1);
}
const userId = admins[0].id;
const jti = crypto.randomUUID();
const token = await new SignJWT({ userId, jti })
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("1h")
  .sign(SECRET);
await pool.query(
  "INSERT INTO sessions (id, user_id, payload, last_activity, ip_address, user_agent) VALUES (?, ?, '{}', UNIX_TIMESTAMP(), '127.0.0.1', 'smoke-api-v1')",
  [jti, userId]
);
const cookie = `skora_session=${token}`;

async function call(method, path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => null);
  return { status: res.status, json };
}

// ── the walk ──────────────────────────────────────────────────────────────
console.log(`Smoke-testing ${BASE} as user #${userId}`);
const stamp = `smoke-${Date.now()}`;

// 1. CREATE
let r = await call("POST", "/api/v1/categories", { name: stamp, slug: stamp });
check("create returns 201", r.status === 201, `got ${r.status} ${JSON.stringify(r.json)}`);
const row = r.json?.data;
const id = row?.id;

if (id) {
  // 2. READ one
  r = await call("GET", `/api/v1/categories/${id}`);
  check("read returns the row", r.status === 200 && r.json?.data?.name === stamp);
  const updatedAt1 = r.json?.data?.updatedAt;

  // 3. LIST with search + filter
  r = await call("GET", `/api/v1/categories?q=${stamp}&pageSize=5`);
  check("list q= finds it", r.status === 200 && r.json?.data?.rows?.some((x) => x.id === id));


  // Tiny pause so the two writes get distinct millisecond timestamps
  // (migration 0048 raised updated_at to TIMESTAMP(3) precision).
  await new Promise((r) => setTimeout(r, 30));

  // 4. UPDATE with optimistic guard (fresh timestamp → 200)
  r = await call("PUT", `/api/v1/categories/${id}`, {
    name: `${stamp}-renamed`,
    expectedUpdatedAt: updatedAt1,
  });
  check("update with fresh expectedUpdatedAt → 200", r.status === 200, `got ${r.status}`);

  // 5. UPDATE with STALE guard → 409
  r = await call("PUT", `/api/v1/categories/${id}`, {
    name: `${stamp}-clobber`,
    expectedUpdatedAt: updatedAt1,
  });
  check("update with stale expectedUpdatedAt → 409", r.status === 409, `got ${r.status}`);

  // 6. Validation → 422 (unknown field)
  r = await call("PUT", `/api/v1/categories/${id}`, { notARealColumn: 1 });
  check("unknown field → 422", r.status === 422, `got ${r.status}`);

  // 7. Incremental sync sees the update
  r = await call("GET", `/api/v1/categories/changes?since=2000-01-01T00:00:00.000Z`);
  check("changes endpoint returns the row", r.status === 200 && r.json?.data?.rows?.some((x) => x.id === id));

  // 8. DELETE
  r = await call("DELETE", `/api/v1/categories/${id}`);
  check("delete returns 200", r.status === 200, `got ${r.status}`);

  // 9. READ after delete → 404
  r = await call("GET", `/api/v1/categories/${id}`);
  check("read after delete → 404", r.status === 404, `got ${r.status}`);
} else {
  fail++;
  console.log("  FAIL could not create the scratch row — aborting the CRUD walk");
}

// 10. Unregistered entity is deny-by-default
r = await call("GET", "/api/v1/sessions");
check("unregistered entity (sessions) → 404", r.status === 404, `got ${r.status}`);

// 11. Sensitive-column protections on `users`
r = await call("GET", "/api/v1/users?pageSize=1");
check("users list omits password hashes", r.status === 200 && !(JSON.stringify(r.json?.data?.rows ?? [])).includes('"password"'));
r = await call("PUT", "/api/v1/users/1", { role: "super_admin" });
check("role escalation via generic PUT → 422", r.status === 422, `got ${r.status}`);
r = await call("PUT", "/api/v1/users/1", { password: "attacker-hash" });
check("password overwrite via generic PUT → 422", r.status === 422, `got ${r.status}`);

// cleanup: remove any scratch rows left over
await pool.query("DELETE FROM categories WHERE name LIKE 'smoke-%'");
await pool.query("DELETE FROM sessions WHERE id = ?", [jti]);
await pool.end();

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
