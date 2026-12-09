# Shared /api/v1 CRUD layer — implementation plan & handoff

Status: implemented and smoke-tested green (scripts/smoke-api-v1.mjs — 10/10)
against live Next dev + MySQL, 2026-12-08.

## What exists now

| Layer | Path |
|---|---|
| Shared contracts (source of truth, dependency-free) | `packages/api-contracts/index.ts` |
| Server registry (deny-by-default, per-entity/per-op roles, row scopes) | `lib/crud/registry.ts` |
| Generic CRUD engine (validation via drizzle-zod, scoping, audit, cache, events) | `lib/crud/engine.ts` |
| Redis cache + epoch invalidation | `lib/crud/cache.ts` |
| Redis pub/sub change events (in-process fallback) | `lib/crud/events.ts` |
| Routes: list/create, get/put/delete, changes, SSE | `app/api/v1/[entity]/route.ts`, `app/api/v1/[entity]/[id]/route.ts`, `app/api/v1/[entity]/changes/route.ts`, `app/api/v1/events/route.ts` |
| Web client service (single seam for new web screens) | `lib/crud/web-client.ts` |
| Mobile contracts copy (regenerate: `npm run sync:contracts`) | skora-mobile `src/api-contracts.ts` |
| Mobile CRUD client + offline outbox + incremental pull | skora-mobile `src/crud.ts` |
| E2E smoke test | `scripts/smoke-api-v1.mjs` (`npm run smoke:api`) |
| Generated API inventory (from the live registry) | `scripts/generate-api-v1-inventory.ts` (`npm run api:v1-inventory`) → `doc/API_V1_INVENTORY.md` |
| Sub-second conflict detection migration | `scripts/generate-datetime3-migration.mjs` → `drizzle/0048_datetime3_updated_at_precision.sql` (62 tables, applied); `lib/db/schema.ts` updated to `fsp: 3` |
| Production rehearsal | build ✓, `next start` smoke 10/10 ✓, SSE change-event streamed in prod mode ✓. Deployment note: prod sets `Secure` on `skora_session` → mobile needs an HTTPS `apiBaseUrl` against prod (Cloudflare edge guide already assumes HTTPS) |
| Sensitive-column protection | `hidden` / `immutable` columns in the registry; users: password hash stripped from responses+cache, password/role writes → 422 (smoke 13/13 total) |
| Per-feature verification checklist | `doc/SHARED_API_VERIFICATION_CHECKLIST.md` |
| Contracts sync script | `scripts/sync-api-contracts.mjs` |
| First wired screen — mobile Medicines browser on the shared API | skora-mobile `src/crud-screens.tsx` + `app/doctor/medicines.tsx` (+ nav row in `app/doctor/(tabs)/index.tsx`) |
| First wired screen — web live catalog manager | `app/admin/shop/manage/page.tsx` (server tier guard) + `manager.tsx` (client: full CRUD via `lib/crud/web-client.ts` + SSE live updates); linked from `/admin/shop` |
| Live-sync for server-rendered pages | `components/live-sync-reloader.tsx` (SSE → debounced `router.refresh()`); mounted on `/admin/appointments` for `appointments` + `consultations` |
| Mobile-wide foreground re-sync | `useDoctorList` (src/doctor-screens.tsx) re-pulls on AppState active — every doctor list reflects web edits made while backgrounded |

## Design decisions (and why)

1. **Registry-driven, not 85 controllers.** `drizzle-zod` derives insert/update
   zod schemas from the Drizzle tables; the registry adds roles per operation,
   search/filter/sort whitelists, and row-scope hooks. Unregistered tables
   404 for everyone (sessions, jobs, cache, RBAC tables, audit logs, device
   tokens, mail settings are all excluded).
2. **Same auth as the whole app.** `skora_session` cookie via the existing
   guards (`requireApiRole` + CSRF origin check + per-user budget). No JWT
   plumbing for clients — mobile already captures and attaches the cookie.
3. **Sync: SSE for web, cursor-pull + push nudge for mobile.** Writes publish
   `ChangeEvent`s on Redis `skora:crud` (in-process EventEmitter fallback when
   `REDIS_URL` is unset). Web: `/api/v1/events` SSE. Mobile: re-fetch on
   foreground/push + `GET /api/v1/:entity/changes?since=<cursor>` (500 rows,
   persisted cursor per entity).
4. **Conflicts: last-write-wins + optional optimistic guard.** PUT may carry
   `expectedUpdatedAt`; mismatch → 409 with the current value. CAVEAT: MySQL
   TIMESTAMP is second-precision, so two writes in the same wall-clock second
   are indistinguishable — the smoke test pauses >1s between writes. If
   sub-second conflict detection matters, add a migration raising hot tables
   to `DATETIME(3)` and use the same guard unchanged.
5. **Cache: read-through with epoch invalidation.** List keys embed
   `crud:{entity}:epoch`; every write INCRs the epoch (Redis) and deletes the
   row key before responding. No Redis → no caching (pass-through, supported
   configuration).
6. **Audit.** Every write calls `auditLog({ action: "api_crud", ... })`
   (new action added to the union in `lib/security/audit-log.ts`).

## Known follow-ups

- **Patient row-scoping:** patient-role users are NOT served by /api/v1
  (their surface stays the curated /api/mobile/patient endpoints). Staff-side
  row scoping uses the existing practice scope (`resolvePracticeDoctorId` +
  `listDoctorIdsFor`); entities scoped only by patientId currently admit all
  staff roles — add `scope` hooks per entity as policies firm up.
- **Web screen rewiring:** new screens should use `lib/crud/web-client.ts`;
  existing server-action screens migrate incrementally.
- **users create/delete stay off** the generic surface (OTP registration flow
  owns user creation); SOS lifecycle stays on its dispatch APIs.
- **Sync of hard deletes:** the changes endpoint returns surviving rows;
  clients diff ids (delete events also arrive via SSE/push).

## Verified end-to-end (live server + MySQL, 2026-12-08)

- `npm run smoke:api` → 10/10 PASS (full CRUD, 409 conflict, 422 validation,
  changes-pull, deny-by-default).
- Cross-platform sync walk on `medicines`: create via shared API (201) →
  `changes?since=<cursor>` finds it → update (200) → second pull with the
  returned cursor returns exactly the one changed row → `?q=` search hit.
  This is the exact flow the mobile Medicines screen runs: full pull on
  mount/search, incremental `pullChanges("medicines")` on app foreground with
  a persisted cursor, pull-to-refresh force-reload.
- Bidirectional loop with the WEB UI: create via `/api/v1/medicines` →
  row visible on the server-rendered `/admin/shop` page → delete → gone.
  `/admin/shop/manage` (live CRUD + SSE) renders for the business `admin`
  role; NOTE: `super_admin` is deliberately 307-redirected off owner pages
  (`/admin/shop/* → /super-admin`), so verify with a business admin
  session, not the platform super-admin.
- Appointments loop: live badge renders on `/admin/appointments`; create via
  `/api/v1/appointments` (with `bookedByRole: "OWNER"` per Invariant A) →
  visible on the page → update 200. DELETE is deliberately 403 from the
  generic API (registry uses `noDelete(STAFF)`; deletion stays behind the
  `appointments-delete` permission + its dedicated action).

## Running it

```bash
# web
cd "D:/skorasoft sites/skoracare_old"
npm i drizzle-zod@^0.8          # once
npm run dev                      # REDIS_URL optional (see .env.example)
npm run smoke:api                # 10/10 checks vs localhost:3999

# mobile
cd C:/skora-mobile
# app.json extra.apiBaseUrl must point at the backend (http://<LAN-IP>:3999)
npm run start
```

Env: `DATABASE_URL` (MySQL), optional `REDIS_URL` (redis://127.0.0.1:6379),
`AUTH_SECRET` — all already documented in `.env.example`.

Local infra: `docker run -d -p 3306:3306 -e MYSQL_ROOT_PASSWORD=... mysql:8`
and `docker run -d -p 6379:6379 redis:7` (or local installs).
