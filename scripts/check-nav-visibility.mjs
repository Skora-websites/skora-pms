// Runnable check: sidebar visibility can never drift from URL enforcement,
// and the role templates grant what the acceptance criteria require.
//
// Roles/permissions audit §1-§2.4 + nav audit §1: every regression this check
// guards against actually shipped once — two sidebar categories sharing the
// name "Clinic Operations", a nav entry whose permission was never in the
// route map (so the page was either unreachable or unguarded), and a
// receptionist template missing the "Upcoming Appointments" modules.
//
// DB-free: parses the nav arrays, route maps, DOCTOR_ONLY_PATHS and the seed
// role templates from source. Run in CI and locally:
//
//   node scripts/check-nav-visibility.mjs
//
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ROOT = `${fileURLToPath(new URL("..", import.meta.url))}/`;
const read = (p) => readFileSync(`${ROOT}${p}`, "utf8");

/** Parse one `const NAV_BY_PERM ... = [ ... ];` array into entry objects. */
function parseNavArray(source, name) {
  const start = source.indexOf(`const ${name}`);
  assert.ok(start !== -1, `${name} not found`);
  // Skip past the inline type annotation (which itself contains brackets,
  // e.g. NavItem["icon"]) to the array literal itself.
  const open = source.indexOf("= [", start) + 2;
  const close = source.indexOf("];", open);
  const body = source.slice(open, close);
  return [...body.matchAll(/\{[^{}]*\}/g)]
    .map((m) => m[0])
    .map((entry) => ({
      perm: /perm:\s*"([^"]+)"/.exec(entry)?.[1],
      label: /label:\s*"([^"]+)"/.exec(entry)?.[1],
      href: /href:\s*"([^"]+)"/.exec(entry)?.[1],
      section: /section:\s*"([^"]+)"/.exec(entry)?.[1] ?? null,
      ownerOnly: /ownerOnly:\s*true/.test(entry),
      doctorOnly: /doctorOnly:\s*true/.test(entry),
    }));
}

/** Parse a `prefix`/`perm` route map into [{ prefix, perm, ownerOnly }]. */
function parseRouteMap(source, name) {
  const start = source.indexOf(`export const ${name}`);
  assert.ok(start !== -1, `${name} not found`);
  const open = source.indexOf("[", start);
  const close = source.indexOf("];", open);
  const body = source.slice(open, close);
  return [...body.matchAll(/\{[^{}]*\}/g)].map((m) => ({
    prefix: /prefix:\s*"([^"]+)"/.exec(m[0])?.[1],
    perm: /perm:\s*"([^"]+)"/.exec(m[0])?.[1],
    ownerOnly: /ownerOnly:\s*true/.test(m[0]),
  }));
}

const permissionsTs = read("lib/auth/permissions.ts");
const adminNav = parseNavArray(read("app/admin/layout.tsx"), "NAV_BY_PERM");
const doctorNav = parseNavArray(read("app/doctor/layout.tsx"), "NAV_BY_PERM");
const adminRoutes = parseRouteMap(permissionsTs, "ADMIN_ROUTE_PERMISSIONS");
const doctorRoutes = parseRouteMap(permissionsTs, "DOCTOR_ROUTE_PERMISSIONS");

const problems = [];

// ── 1. No two sidebar categories share a name (audit §1.2) ──────────────
// A section caption may repeat only inside ONE contiguous run; reappearing
// after another section started rendered two same-named headers.
for (const [shell, nav] of [["admin", adminNav], ["doctor", doctorNav]]) {
  const seen = new Set();
  let current = null;
  for (const entry of nav) {
    const section = entry.section ?? "(none)";
    if (section !== current) {
      if (seen.has(section)) {
        problems.push(
          `${shell} sidebar: section "${entry.section}" appears in two separate runs (duplicate category header)`
        );
      }
      seen.add(section);
      current = section;
    }
  }
}

// ── 2. Unique labels per shell ──────────────────────────────────────────
for (const [shell, nav] of [["admin", adminNav], ["doctor", doctorNav]]) {
  const labels = nav.map((n) => n.label);
  const dupes = labels.filter((l, i) => labels.indexOf(l) !== i);
  if (dupes.length) problems.push(`${shell} sidebar: duplicate labels ${[...new Set(dupes)].join(", ")}`);
}

// ── 3. Every nav entry is URL-guarded by the SAME permission ────────────
// A nav item the route map does not know is either unreachable for the
// roles that hold the perm, or reachable WITHOUT holding it (audit M1).
for (const [shell, nav, routes] of [
  ["admin", adminNav, adminRoutes],
  ["doctor", doctorNav, doctorRoutes],
]) {
  for (const entry of nav) {
    const route = routes.find(
      (r) => entry.href === r.prefix || entry.href.startsWith(r.prefix + "/")
    );
    if (!route) {
      problems.push(`${shell} nav "${entry.label}" (${entry.href}) has no route-permission entry`);
      continue;
    }
    if (route.perm !== entry.perm) {
      problems.push(
        `${shell} nav "${entry.label}" gates on "${entry.perm}" but the route map requires "${route.perm}"`
      );
    }
    if (shell === "doctor" && entry.doctorOnly) {
      const listed = permissionsTs.includes(`"${entry.href}"`);
      if (!listed) {
        problems.push(`doctor nav "${entry.label}" is doctorOnly but "${entry.href}" is not in DOCTOR_ONLY_PATHS`);
      }
    }
  }
}

// ── 4. Receptionist can open every page under "Upcoming Appointments" ───
// The seed template is the receptionist role's effective permission set.
const seed = read("scripts/seed.ts");
const tmplStart = seed.indexOf("receptionistRoleId,");
assert.ok(tmplStart !== -1, "receptionist role template not found in scripts/seed.ts");
const tmplBody = seed.slice(tmplStart, seed.indexOf("\n      ],", tmplStart));
const receptionistPerms = new Set([...tmplBody.matchAll(/"([a-z-]+)"/g)].map((m) => m[1]));

// The admin sidebar's Upcoming Appointments group, expressed as the doctor/
// receptionist panel's nav (home-visit module + consultation pages gated on
// the dashboard module).
for (const perm of ["dashboard", "home-visit"]) {
  if (!receptionistPerms.has(perm)) {
    problems.push(`receptionist role template is missing "${perm}" — front desk cannot open the Upcoming Appointments pages`);
  }
}

// Informational: receptionist-visible nav entries the template does NOT
// cover (fine — hidden is the correct direction — but printed for review).
const hidden = doctorNav
  .filter((n) => !n.doctorOnly && !receptionistPerms.has(n.perm))
  .map((n) => n.label);
if (hidden.length) {
  console.log(`check-nav-visibility: receptionist panel hides (no perm): ${hidden.join(", ")}`);
}

// ── 5. Booking UI follows canBookAppointments everywhere ────────────────
// Owners, doctors and clinic managers must never see (nor reach) a Book
// Appointment control (manager exclusion per the live-site nav report
// 2026-12); receptionists book and must hold the action grant.
const userTs = read("lib/auth/user.ts");
assert.ok(
  /role === "doctor" \|\|\s*(user\.)?role === "admin" \|\|\s*(user\.)?role === "manager"\s*\)\s*return false;\s*return hasPermission\((user\.id|userId), "appointments-create"\)/.test(
    userTs
  ),
  'canBookAppointments must exclude doctor/admin/manager and require "appointments-create"'
);
for (const page of [
  "app/admin/appointments/book/page.tsx",
  "app/doctor/appointments/book/page.tsx",
]) {
  if (!read(page).includes("canBookAppointments")) {
    problems.push(`${page} does not guard direct URL access with canBookAppointments`);
  }
}
for (const page of [
  "app/admin/appointments/page.tsx",
  "app/doctor/appointments/page.tsx",
  "app/admin/page.tsx",
  "app/admin/patients/[id]/page.tsx",
  "app/doctor/patients/[id]/page.tsx",
]) {
  if (!read(page).includes("canBookAppointments")) {
    problems.push(`${page} renders booking UI without the canBookAppointments gate`);
  }
}

// ── Report ──────────────────────────────────────────────────────────────
console.log(
  `check-nav-visibility: admin=${adminNav.length} entries, doctor=${doctorNav.length} entries, ` +
    `receptionist template=${receptionistPerms.size} perms`
);
assert.deepEqual(
  problems,
  [],
  `nav visibility audit failed:\n  - ${problems.join("\n  - ")}`
);
console.log("check-nav-visibility: all assertions passed");
