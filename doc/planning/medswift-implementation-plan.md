# MedSwift PMS & Mobile-Only SOS Dispatch Platform — Implementation Plan

**Status:** Draft for review · **Date:** 2026-12 · **Source of truth:** MedSwift spec v1 (audit prompt) + `AUDIT` findings against the legacy SkoraCare codebase.
>
> **Verification record (2026-12):** every claim in D1 was re-verified file-by-file in `doc/audit/MEDSWIFT_SPEC_AUDIT_2026-12.md`. In the meantime, the legacy repo received the two DB-layer invariant patches early (migration `drizzle/0030_invariant_columns.sql`: `appointments.booked_by_role` + `sos_requests.source_platform` with CHECKs, plus the missing doctor grant revokes for edit/delete/cancel) so the invariants hold even before ETL. The ETL backfill note in §14.2 stands: legacy rows keep NULL.

> Context: the existing `skoracare_old` repo is a Next.js monolith on MySQL with a Capacitor shell. It implements ~55% of the MedSwift intent, but the spec's architecture (PostGIS, Redis Geo, BullMQ cascade, true native app, Fastify/Socket.io) cannot be retrofitted onto it cleanly. This plan targets a **new pnpm monorepo** with a **one-time data ETL** from the legacy MySQL database. An incremental strangler-migration is documented as the fallback in §16.

---

## 1. Decision Log

| # | Decision | Choice | Rationale |
|---|----------|--------|-----------|
| D1 | Build strategy | **Greenfield monorepo + one-time ETL** | Invariants (§11) must be baked into DDL from day 1; legacy MySQL schema has no `booked_by_role`, no `source_platform`, no spatial types |
| D2 | ORM | **Drizzle ORM (pg)** | Team already knows it (`skoracare_old` uses Drizzle/MySQL); first-class PostGIS + enum + CHECK support; SQL-transparent |
| D3 | Monorepo tooling | pnpm workspaces + Turborepo | Standard for shared `packages/*` contracts |
| D4 | Validation | Zod 4 in `packages/contracts`, shared by web/mobile/api/worker | One schema source; Fastify type-provider + RN form validation |
| D5 | Realtime | Socket.io 4.8 + Redis adapter | Spec-mandated; Redis adapter enables multi-instance API |
| D6 | Queues | BullMQ 5 in a dedicated `apps/worker` process | Dispatch cascade timers must never compete with API request load |
| D7 | Mobile | Expo SDK 58 dev builds (not Expo Go) | Background location + Notifee full-screen intent require native modules |
| D8 | Mobile-only enforcement | Header-based platform gate + device registry now; Play Integrity / App Attest in Phase 5 | Honest threat model: headers raise the bar, attestation proves it |
| D9 | Payments | Razorpay Route (linked accounts) + webhook-driven ledger | Split payouts must be reconciliation-safe, not fire-and-forget |
| D10 | Masked calling | Exotel (primary, India) behind a provider interface; Twilio adapter stub | One integration at a time; swap without touching SOS flow |

---

## 2. Verified Tech Stack Matrix

All versions verified against vendor release notes (Dec 2026).

| Layer | Component | Version | Notes |
|---|---|---|---|
| Web | Next.js | 16.x | App Router, Server Components |
| Web | React | 19.2+ | |
| Web | TypeScript | 5.8+ | Strict mode repo-wide |
| Web | Tailwind CSS | 4.x | |
| Mobile | Expo SDK | 58 | Released 2026-10-15; iOS 27 / iPhone Duo ready |
| Mobile | React Native | 0.88 | New Architecture is the default and stays on |
| Mobile | Location | `expo-location` + `expo-task-manager` | Android foreground service; iOS background mode |
| Mobile | Maps | `react-native-maps` | |
| Mobile | Notifications | `@notifee/react-native` | Full-screen intent (Android), critical alert bridge (iOS) |
| API | Node.js | 26.x LTS ('Lithium') | LTS since 2026-10-28, supported to 2029-04 |
| API | Fastify | 5.x | + `@fastify/jwt`, `@fastify/helmet`, `@fastify/rate-limit`, `fastify-type-provider-zod` |
| Realtime | Socket.io | 4.8+ | + `@socket.io/redis-adapter` |
| Data | PostgreSQL | 18 | |
| Data | PostGIS | 3.5 | `geography(Point,4326)`, GiST indexes |
| Data | ORM/migrations | Drizzle + drizzle-kit (pg) | |
| Cache/Geo | Redis | 8.10+ | GEOADD/GEOSEARCH, SETNX locks, pub/sub |
| Queues | BullMQ | 5.x | Delayed jobs, job dedupe, flows |
| Payments | Razorpay Route | — | Linked accounts, transfers, webhooks |
| Voice | Exotel / Twilio | — | Masked number bridging |
| Maps/ETA | Google Maps Platform | — | Directions + Distance Matrix |
| Push | FCM HTTP v1 + APNs | — | High-priority data msgs; APNs critical alerts |

---

## 3. Monorepo Layout

```
medswift/
├── apps/
│   ├── web/            # Next.js 16 — patient, receptionist, doctor-lite, owner portal
│   ├── mobile/         # Expo 58 — patient app + doctor app (one binary, role-gated)
│   ├── api/            # Fastify 5 — REST + Socket.io
│   └── worker/         # BullMQ 5 — dispatch, escalation, expiry, ledger, notify
├── packages/
│   ├── contracts/      # Zod schemas + TS types + Socket.io event maps (single source)
│   ├── db/             # Drizzle schema, migrations, PostGIS DDL, seed
│   ├── auth/           # JWT issuing/verification, RBAC scopes, device binding
│   ├── geo/            # Haversine, geofence, ETA helpers (shared web+api)
│   ├── notify/         # FCM/APNs/web-push/WhatsApp adapters
│   └── config/         # eslint, tsconfig, tailwind preset
├── infra/
│   ├── docker-compose.yml        # postgres:18-postgis, redis:8.10
│   ├── migrate/                  # legacy MySQL → PG ETL scripts
│   └── deploy/                   # Dockerfiles, systemd/PM2 units, nginx
└── turbo.json, pnpm-workspace.yaml
```

**Rule:** `apps/*` never import from each other. Everything crosses through `packages/contracts` (types) and `packages/db` (data access).

---

## 4. Database Design (PostgreSQL 18 + PostGIS 3.5)

### 4.1 Core tables (summary)

| Table | Purpose | Key columns |
|---|---|---|
| `users` | All accounts | `id`, `phone_e164` (unique), `email`, `password_hash`, `role` enum, `status` |
| `clinics` / `branches` | Owner's practices | `owner_id`, `gstin`, `address`, `location geography(Point,4326)` |
| `doctor_profiles` | Doctor ops data | `user_id`, `specialization`, `sos_on_duty bool`, `current_location geography(Point,4326)`, `location_updated_at`, `active_device_id` |
| `patients` | UHID registry | `uhid` (per-practice seq, unique), `abha_id` (validated), `owner_id` |
| `appointments` | OPD bookings | `doctor_id`, `patient_id`, `slot_start`, `status`, **`booked_by_role`** |
| `doctor_slot_blocks` | Leave/slot blocking | `doctor_id`, `from_ts`, `to_ts`, `reason` |
| `encounters` | Clinical visit | `appointment_id`, `vitals jsonb`, `soap_note_encrypted bytea`, `icd10_codes text[]` |
| `prescriptions` | e-Rx | `encounter_id`, `items jsonb`, `pdf_key` |
| `invoices` / `invoice_items` | GST billing | `gst_rate`, `hsn_sac`, `cgst`, `sgst`, `total` |
| `payments` | Split payments | `mode` enum(upi,card,cash), `razorpay_payment_id`, `amount` |
| `ledger_transactions` | Payout split | `source_type` enum(opd,sos), `doctor_payout`, `owner_commission`, `gst_amount`, `settlement_status` |
| `sos_requests` | Emergencies | `patient_id`, `status`, `pickup geography`, `fare_estimate`, `surge_multiplier`, **`source_platform`** |
| `sos_offers` | Per-round offers | `sos_request_id`, `doctor_id`, `round`, `radius_km`, `responded_at`, `response` |
| `sos_events` | State timeline | `sos_request_id`, `event`, `at`, `actor_id` |
| `device_tokens` | Push targets | `user_id`, `platform`, `fcm_token`, `apns_env`, `last_seen_at` |
| `audit_logs` | Immutable trail | `actor_id`, `action`, `resource`, `phi boolean`, `detail jsonb`, `ip`, `at` |
| `owner_pricing_config` | SOS fare rules | `base_fare`, `per_km`, `surge_rules jsonb`, `radius_rounds jsonb` |

### 4.2 Invariant DDL (non-negotiable, from migration 0001)

```sql
-- Invariant A: doctors never create/reschedule/cancel appointments
ALTER TABLE appointments
  ADD CONSTRAINT appointments_booked_by_role_chk
  CHECK (booked_by_role IN ('RECEPTIONIST','PATIENT','OWNER'));

-- Invariant B: SOS originates only from the native apps
ALTER TABLE sos_requests
  ADD CONSTRAINT sos_requests_source_platform_chk
  CHECK (source_platform IN ('ios','android'));
```

### 4.3 Indexes & constraints that matter for the hot paths

```sql
-- Nearest-doctor discovery (the hot emergency query)
CREATE INDEX doctor_profiles_sos_geo_idx ON doctor_profiles
  USING GIST (current_location) WHERE sos_on_duty;

-- Double-booking prevention: one live appointment per doctor per slot
CREATE UNIQUE INDEX appointments_doctor_slot_live_idx ON appointments (doctor_id, slot_start)
  WHERE status IN ('PENDING','CONFIRMED','IN_CONSULTATION');

-- Slot-block overlap guard (exclusion constraint via btree_gist)
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE doctor_slot_blocks
  ADD CONSTRAINT slot_blocks_no_overlap
  EXCLUDE USING GIST (doctor_id WITH =, tstzrange(from_ts, to_ts) WITH &&);

-- Dispatch round history + idempotency
CREATE UNIQUE INDEX sos_offers_round_uniq ON sos_offers (sos_request_id, doctor_id, round);

-- Audit log immutability
REVOKE UPDATE, DELETE ON audit_logs FROM app_user;
CREATE RULE audit_no_update AS ON UPDATE TO audit_logs DO INSTEAD NOTHING;
```

### 4.4 Data protection

- `encounters.soap_note_encrypted`, `prescriptions` payload: AES-256-GCM envelope encryption via app layer (`packages/auth/crypto`), keys in KMS/env — receptionist-role DB access never sees plaintext.
- All timestamps `timestamptz`; money in `numeric(12,2)`; coordinates `numeric(10,7)` mirrored as generated `geography` columns.

---

## 5. Backend API (`apps/api` — Fastify 5)

### 5.1 Bootstrap

- Fastify 5 + `@fastify/helmet`, `@fastify/cors` (allowlist: web origin + Capacitor scheme), `@fastify/rate-limit` (Redis store), `@fastify/jwt` (RS256; access 15 min, refresh 30 d, rotation), `@fastify/multipart` for uploads (S3-compatible storage).
- Validation: every route declares a Zod schema from `packages/contracts` via `fastify-type-provider-zod`. No route accepts unvalidated bodies.
- Error contract: `{ error: { code, message, field? } }` with stable codes (`ROLE_FORBIDDEN`, `SOS_MOBILE_APP_REQUIRED`, `SLOT_BLOCKED`, `SLOT_TAKEN`, `RATE_LIMITED`, …). UI keys off `code`, never the message string.

### 5.2 Route map (v1)

```
POST   /api/v1/auth/login | refresh | logout | device-bind
POST   /api/v1/patients                      # UHID generation, ABHA validation
GET    /api/v1/patients/:id
POST   /api/v1/appointments                  # RBAC: RECEPTIONIST|PATIENT|OWNER only
PATCH  /api/v1/appointments/:id              # RBAC: RECEPTIONIST|OWNER only
POST   /api/v1/doctors/me/slot-blocks        # doctor's ONLY write on scheduling
GET    /api/v1/doctors/me/opd-queue          # read-only queue
POST   /api/v1/encounters                    # doctor only; writes SOAP/Rx
POST   /api/v1/billing/invoices              # receptionist/owner; GST itemized
POST   /api/v1/billing/invoices/:id/payments # split payment capture
PATCH  /api/v1/doctors/me/sos-status         # mobile-only; single-active-device
POST   /api/v1/sos/requests                  # mobile-only patient
GET    /api/v1/sos/:id                       # party-scoped status
POST   /api/v1/sos/:id/call                  # mobile-only; masked bridge
POST   /api/v1/sos/:id/verify-otp            # doctor only; 4-digit start_otp
POST   /api/v1/sos/:id/complete              # doctor only; emergency EMR + Razorpay
GET    /api/v1/admin/sos/live                # owner command map (read-only)
PUT    /api/v1/admin/sos/pricing             # owner fare/surge/radius rules
POST   /api/v1/webhooks/razorpay             # signature-verified, idempotent
```

### 5.3 RBAC middleware

```ts
// packages/auth/rbac.ts
export const roles = ['OWNER','RECEPTIONIST','DOCTOR','PATIENT'] as const;

export function requireRole(...allowed: Role[]) {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const role = req.user?.role;
    if (!role || !allowed.includes(role))
      return reply.code(403).send({ error: { code: 'ROLE_FORBIDDEN' } });
  };
}

// Invariant A, API layer — explicit deny wins over any allow-list
export const blockDoctorAppointments =
  requireRole('RECEPTIONIST', 'PATIENT', 'OWNER'); // DOCTOR absent by construction
```

Applied on `POST /appointments` and `PATCH /appointments/:id`. Defense in depth: the service layer re-checks `req.user.role !== 'DOCTOR'` before any appointment write (mirrors legacy `actions.ts:197` pattern), and the DB CHECK (§4.2) is the final wall.

### 5.4 Mobile-only guard (Invariant B, API layer)

```ts
// packages/auth/mobile-gate.ts
export function requireMobilePlatform() {
  return async (req: FastifyRequest, reply: FastifyReply) => {
    const platform = req.headers['x-client-platform'];
    const deviceId  = req.headers['x-device-id'];
    const build     = req.headers['x-app-build'];
    if ((platform !== 'ios' && platform !== 'android') || !deviceId || !isShippedBuild(build)) {
      return reply.code(403).send({ error: { code: 'SOS_MOBILE_APP_REQUIRED' } });
    }
    // Device must be registered to THIS user (single-active-device binding)
    const ok = await devices.isBound(req.user.id, String(deviceId), String(platform));
    if (!ok) return reply.code(403).send({ error: { code: 'DEVICE_NOT_BOUND' } });
  };
}
```

- Applied to **every** `/api/v1/sos/*` route and `PATCH /doctors/me/sos-status`.
- Socket.io `/sos` namespace runs the identical check in `io.of('/sos').use(...)` from the handshake `auth` payload; reject → `connect_error` with the same code.
- Phase 5 hardening: verify Play Integrity (Android) / App Attest (iOS) nonce server-side before accepting `X-Device-ID` for the first time.

---

## 6. Real-Time Layer (Socket.io 4.8)

### 6.1 Namespaces & rooms

| Namespace | Auth | Rooms | Events out | Events in |
|---|---|---|---|---|
| `/opd` | JWT, clinic-scoped | `clinic:{id}`, `doctor:{id}` | `queue:update`, `token:called`, `slot:blocked` | — (read-only clients) |
| `/sos` | JWT + `requireMobilePlatform` | `sos:{requestId}`, `doctor:{id}`, `patient:{id}` | `sos:offer`, `sos:status`, `sos:doctor:location`, `sos:eta` | `doctor:location:ping`, `sos:accept`, `sos:decline` |
| `/admin` | JWT OWNER | `owner:{id}` | `sos:live:update` (map feed) | — |

### 6.2 Guarantees

- Redis adapter (`@socket.io/redis-adapter`) → horizontal scale; rooms survive instance restarts.
- Handshake JWT verified; room joins are **server-side only** (`socket.join()` after authorization checks) — clients never choose room names.
- `doctor:location:ping` payload: `{ lat, lng, heading, speed, at }` validated by Zod, rate-limited server-side to ≥1/2s per doctor (drops floods).
- Every state-changing event is also persisted (`sos_events`) so SSE/REST polling can reconstruct state after reconnect — sockets are an optimization, not the source of truth.

---

## 7. SOS Dispatch Engine (`apps/worker` — BullMQ 5 + Redis 8.10)

### 7.1 Trigger pipeline (`POST /api/v1/sos/requests`)

1. Guard chain: JWT → `requireMobilePlatform` → `authRateLimit.emergency` (Redis) → active-request check.
2. Insert `sos_requests` row: `status='SEARCHING'`, `source_platform` from verified header, `pickup` geography.
3. Fare estimate: `base + per_km × haversine(pickup, nearest clinic) × surge(now, config)` from `owner_pricing_config`.
4. Fire emergency-contact SMS/WhatsApp (async queue `notify:emergency-contact`).
5. `dispatchQueue.add('round', { sosId, round: 1 }, { jobId: `sos:${id}:r1`, delay: 0 })`
   plus `round:2` at +20s, `round:3` at +40s, `expire` at +60s — **all enqueued up front** with deterministic jobIds so BullMQ dedupe makes re-triggering idempotent.

### 7.2 Cascade rounds (spec timings)

| Window | Job | Action |
|---|---|---|
| 0–20s | `round:1` | `GEOSEARCH doctors:sos:online BYRADIUS 3 km ASC` → offer to nearest on-duty doctor (push + socket) |
| 20–40s | `round:2` | If still SEARCHING: widen to **5 km**, next-nearest not-yet-offered doctor |
| 40–60s | `round:3` | If still SEARCHING: widen to **8 km**, broadcast to **top 3** available |
| >60s | `expire` | If still SEARCHING: `status='EXPIRED'`, push fallback ambulance/helpline card to patient app, notify owner dashboard |

Each round checks current status **inside the job** (`SELECT ... FOR UPDATE`) — a late job after acceptance is a no-op.

### 7.3 Redis structures

```
GEOADD doctors:sos:online  <lng> <lat>  doctor:{id}        # on SOS-online
score = unix expiry (now + 90s); ZREMRANGEBYSCORE sweep in the 4s ping handler
SET  lock:sos:accept:{requestId}  doctor:{id} NX EX 10     # concurrency lock
SET  device:doctor:{id}  {socketId}  NX EX 0               # single-active-device
SETEX otp:sos:{requestId}  300  {hashed_otp}                # start_otp verify window
```

### 7.4 Accept race (belt and braces)

```ts
const got = await redis.set(`lock:sos:accept:${id}`, doctorId, { NX: true, EX: 10 });
if (!got) return { error: 'ALREADY_ACCEPTING' };
const res = await db.update(sosRequests)
  .set({ status: 'ACCEPTED', acceptedBy: doctorId, acceptedAt: now() })
  .where(and(eq(sosRequests.id, id), eq(sosRequests.status, 'SEARCHING')))
  .returning();
if (res.length === 0) { await redis.del(lock); return { error: 'ALREADY_ACCEPTED' } }
// cancel pending round jobs, emit sos:status, push doctor details + ETA + start_otp to patient
```

The Redis lock absorbs the stampede; the DB conditional UPDATE is the correctness guarantee if Redis is lost.

### 7.5 Location write coalescing

`doctor:location:ping` (every 4s): validate → `GEOADD` + expiry refresh in Redis → buffer in memory/Redis list → flush `doctor_profiles.current_location` to PostGIS every 15s or 4 pings (per doctor). Avoids 900 rows/hour/doctor of pointless row churn while keeping `GEOSEARCH` fresh.

### 7.6 Auto-pause during OPD

On `encounter` start (status → `IN_CONSULTATION`), the API emits `sos:duty:pause` → worker sets `doctor_profiles.sos_paused_reason='OPD_CONSULT'`, removes the doctor from the Redis geo set, and the UI badge flips to "SOS paused — in consultation". On encounter completion the doctor is re-geoadded if still on duty. Configurable per owner (hard pause vs flag-only) via `owner_pricing_config.sos_pause_mode`.

---

## 8. Mobile App (`apps/mobile` — Expo SDK 58 / RN 0.88)

### 8.1 Setup

- `create-expo-app` → SDK 58, **development builds** (EAS), New Architecture on (default). Expo Go is not used in production flows (background location + Notifee need native modules).
- One binary, role-gated shells: Patient (SOS, appointments, bills) and Doctor (duty toggle, dispatch, EMR). Login determines the shell.
- Navigation: Expo Router (Stack + NativeTabs). State: TanStack Query + Socket.io client. Storage: `expo-secure-store` for tokens; `expo-sqlite` for the offline outbox.

### 8.2 SOS duty & background location (Flow 2)

- Toggle `SOS Online` → `PATCH /doctors/me/sos-status` with `X-Device-ID`; server revokes the previous device binding (`active_device_id`), old device gets a `force-logout` push.
- **Android:** `expo-location` `startLocationUpdatesAsync` with `foregroundService: true`, persistent "SOS duty active" notification channel, `timeInterval: 4000`.
- **iOS:** background location capability (`allowsBackgroundLocationUpdates`), `showsBackgroundLocationIndicator`, plus `expo-task-manager` task as a safety net.
- Each fix → emit `doctor:location:ping` on `/sos` socket (reconnect-with-backoff wrapper); when the socket is down, buffer to SQLite and flush on reconnect (never drop fixes silently).
- **Wake-up:** FCM HTTP v1 data-only message, `priority: high`, Android `fullScreenIntent` via Notifee (`showAsAlarm`), iOS APNs `interruption-level: critical` + `volume` (critical-alert entitlement required from Apple). Acceptance action buttons (Accept / Decline) directly on the notification.

### 8.3 Patient SOS UX (Flow 3/4)

- One-tap trigger screen: GPS pin (auto + draggable), landmark/address text, emergency tag. Shows fare estimate **before** confirm.
- Post-accept: doctor card, animated marker (interpolate between `sos:doctor:location` fixes, 4s cadence), live ETA (server-computed via Distance Matrix, pushed on `/sos`), masked-call button, `start_otp` display, cancel with reason.
- EXPIRED fallback: ambulance/helpline card with one-tap dial.

### 8.4 Doctor emergency EMR + offline resilience (Flow 4/6)

- Arrival geofence: client detects ≤150 m from patient pin → status `ARRIVED` (server verifies distance server-side too; client hint only).
- OTP entry → `POST /sos/:id/verify-otp` → `IN_CONSULTATION`.
- EMR form (complaint, vitals, diagnosis, notes, transfer flag) writes to a **local SQLite outbox first**, then syncs. Every outbox row: `{ endpoint, payload, idempotencyKey }`; `POST /sos/:id/complete` carries the key so a retry after reconnect can never double-complete or double-charge.
- Payment: Razorpay mobile SDK on `complete` response (order created server-side); ledger split happens webhook-side, not client-side.

---

## 9. Web Portal (`apps/web` — Next.js 16)

| Surface | Scope |
|---|---|
| Patient portal | Appointments (self-booking), invoices, records. **No SOS trigger — renders the app-download card instead** |
| Receptionist | Registration/UHID, booking, OPD queue board, GST invoicing, payments. **No clinical data endpoints reachable** |
| Doctor (web) | Read-only OPD queue, slot/leave blocks, schedule. **No booking UI, no SOS dispatch UI** |
| Owner / Admin | Branches, doctor onboarding, pricing/surge/radius config, **read-only live SOS command map** (`/admin/sos/live`), ledger dashboard |

- Realtime via the same Socket.io namespaces (web clients join `/opd` and `/admin`; `/sos` namespace rejects them at handshake — `SOS_MOBILE_APP_REQUIRED`).
- SOS live map: read-only marker feed + status timeline; owner can nudge (`re-dispatch`, `cancel-with-notice`) — actions write events, never mutate state directly.
- Server Components for lists/dashboards; client components only where realtime or maps need them.

---

## 10. Integrations

| Integration | Design |
|---|---|
| **Razorpay Route** | Owner = linked account per clinic. OPD invoice & SOS completion create a transfer at capture: `doctor_payout` / `owner_commission` / GST computed from `owner_pricing_config`. `payment.captured` + `transfer.settled` webhooks are signature-verified and idempotent (`event_id` unique index) before writing `ledger_transactions` |
| **Exotel (voice)** | `POST /sos/:id/call` → create ExoPhone masked session (patient ↔ doctor). Real numbers never leave the server; API responses carry only the virtual number. Twilio adapter behind the same `VoiceProvider` interface for non-India deployments |
| **Google Maps** | Distance Matrix for ETA (cached 30s per pair in Redis); Directions polyline for the tracking map; geocoding for landmark text |
| **WhatsApp/SMS** | Emergency-contact alert (transactional provider), OTP delivery, invoice links. Templates pre-registered |
| **ABDM** | ABHA ID validation at patient registration (sandbox first); health-locker linkage is a Phase 6 stretch |

---

## 11. Three-Layer Invariant Enforcement Matrix

| Invariant | UI layer | API/Socket layer | DB layer |
|---|---|---|---|
| **A. Doctors cannot create/reschedule/cancel appointments** | Doctor web + mobile shells contain no booking/reschedule/cancel affordances; `/doctor/appointments/book` route redirects doctors (pattern proven in legacy `app/doctor/appointments/book/page.tsx`) | `requireRole('RECEPTIONIST','PATIENT','OWNER')` on both mutation routes → `403 ROLE_FORBIDDEN`; service layer re-check; socket `/opd` is read-only for doctors | `CHECK (booked_by_role IN ('RECEPTIONIST','PATIENT','OWNER'))` + `NOT NULL`; doctors' writes to `appointments` also blocked by a `BEFORE INSERT/UPDATE` trigger asserting `current_role` app context, if defense-in-depth is escalated in Phase 5 |
| **B. SOS exists only on native mobile** | Web patient: app-download card, no trigger. Web doctor: no dispatch UI. Mobile-only surfaces | `requireMobilePlatform` on all `/sos/*` HTTP + `/sos` namespace handshake → `403 SOS_MOBILE_APP_REQUIRED`; device-binding check | `CHECK (source_platform IN ('ios','android'))` + `NOT NULL`; `source_platform` written only from the verified header inside the service layer |

**Test gates:** invariant tests run in CI against all three layers (§15) — a PR that relaxes any layer fails the build.

---

## 12. Flow Implementation Map (Flows 1–6 → components)

| Flow | Steps | Implementing components |
|---|---|---|
| **1. OPD lifecycle** | UHID + ABHA → booking (slot-block aware, double-book-proof) → live token queue → SOAP/ICD-10/e-Rx → GST invoice + split payments | `packages/db` §4.1 tables; `POST /patients` (UHID seq per practice, ABHA validator); unique slot index (§4.3) + exclusion-constrained `doctor_slot_blocks`; `/opd` namespace `queue:update`; `POST /encounters` (doctor-only, encrypted SOAP); `POST /billing/invoices` + payments; Razorpay Route transfer on capture |
| **2. Duty & location pipeline** | Toggle → device binding → 4s pings → Redis Geo + PostGIS sync → OPD auto-pause | §8.2 (mobile), §7.3/7.5 (Redis + coalesced writes), §7.6 (auto-pause) |
| **3. SOS trigger & cascade** | Trigger + fare + contact alert → 3/5/8 km rounds at 20s steps → EXPIRED fallback → SETNX accept → wake-up pushes | §7.1–7.4; Notifee full-screen intent + APNs critical alerts (§8.2) |
| **4. Tracking, masked call, OTP, closure** | ACCEPTED details + ETA + OTP → animated marker → masked bridge → ARRIVED → verify-otp → complete + transfer + ledger | `/sos` events (§6.1); `VoiceProvider` (§10); geofence + `verify-otp`; `POST /sos/:id/complete` with idempotency key → Razorpay → `ledger_transactions` |
| **5. Owner governance** | Branch mgmt, doctor onboarding, pricing/surge/radius config, live command map, commission split | `apps/web` admin surface + `/api/v1/admin/*`; `owner_pricing_config`; `GET /admin/sos/live` read-only feed; ledger dashboard reconciled from Razorpay webhooks |
| **6. Security & DPDP & offline** | Receptionist zero-access to clinical data; immutable audit; offline EMR queue | Role-scoped API (no SOAP/diagnosis fields in any receptionist-accessible response — enforced in `packages/contracts` response schemas); append-only `audit_logs` on every PHI read/write; SQLite outbox with idempotent sync (§8.4) |

---

## 13. Security & DPDP Act 2023 Compliance

1. **PHI minimization by schema:** receptionist-facing response schemas in `packages/contracts` physically exclude SOAP/diagnosis/SOS-medical fields — the type system makes the leak a compile error, not a review catch.
2. **Encryption:** TLS 1.3 everywhere; SOAP notes + Rx payloads AES-256-GCM at rest (app-layer, KMS-held keys); Redis requires auth + TLS; no PHI in Redis keys or queue payloads (queue jobs carry IDs only).
3. **Audit:** middleware logs every read/write touching PHI (actor, resource, action, IP, timestamp) to append-only `audit_logs` (§4.3). Patient-facing "who accessed my record" export = DPDP readiness feature.
4. **Consent:** explicit consent artifacts at registration and before each SOS dispatch (`consent_records`); withdrawal honored by data-purge job.
5. **Retention:** BullMQ scheduled job purges/anonymizes per retention policy (configurable per owner); SOS raw location traces auto-expire (only trip summary retained).
6. **Secrets:** never in repo; `.env.example` only; runtime secrets via host env/secret manager. Razorpay webhook signature + Exotel callback signature verified.
7. **Mobile attestation (Phase 5):** Play Integrity API + iOS App Attest bound to `device_tokens` registration.

---

## 14. Data Migration from SkoraCare (MySQL → PostgreSQL)

One-time ETL in `infra/migrate/` (Node scripts, mysql2 → pg, chunked, resumable):

1. **Pre:** freeze writes (maintenance window) or run against a recent dump (`skoracares-production.sql`).
2. **Transform:** MySQL `datetime` → `timestamptz` (IST-aware), `decimal` → `numeric`, enums → PG enums, user/role/permission graph → `users`+`roles`; clinic lat/lng → `geography(Point,4326)`; backfill `booked_by_role` for historical appointments from the legacy actor columns (legacy rows keep their value; the CHECK applies to new writes — for history, allow `booked_by_role` NULL or add `'LEGACY'` to the CHECK and drop it after validation).
3. **Validate:** row-count + checksum per table, FK orphan sweep, UHID uniqueness, geocoded coordinates spot-check.
4. **Cutover:** deploy API against PG → smoke tests (booking, SOS dry-run in staging geo) → DNS flip → keep MySQL read-only for 30 days as archive.
5. **Mobile users:** the Capacitor app shows a forced-upgrade screen pointing at the new Expo app store listings; deep links preserve session handoff where possible.

---

## 15. Testing, CI/CD, Observability

- **Unit:** contracts (Zod), fare/surge calculator, escalation radius logic, ledger split math.
- **Integration (API):** route + RBAC matrix, including the two invariants (doctor→403 ROLE_FORBIDDEN; web/missing-header→403 SOS_MOBILE_APP_REQUIRED); slot-block and double-booking races; SETNX accept race (parallel accept test).
- **E2E:** Playwright (web) + Maestro (mobile): full SOS journey on simulators with mocked GPS.
- **Load:** k6 on `doctor:location:ping` (target: 1k doctors × 0.25 Hz) and GEOSEARCH p99 < 50 ms.
- **CI:** GitHub Actions — typecheck, lint, unit, integration (pg:18-postgis + redis:8.10 services), EAS build on mobile PRs, migration dry-run.
- **Observability:** pino structured logs, OpenTelemetry traces (API + worker), BullMQ queue-depth alerts, Sentry (all three apps), uptime probe on `/healthz` + socket handshake.

---

## 16. Phased Roadmap

| Phase | Weeks | Deliverable | Exit criteria |
|---|---|---|---|
| 0 — Foundations | 1–2 | Monorepo, docker-compose (pg18+postgis, redis 8.10), CI, `packages/contracts` skeleton | `pnpm dev` boots all apps; CI green |
| 1 — Data & Auth | 3–5 | Full schema + migrations, JWT auth, RBAC, device registry, audit middleware | Invariant DDL in migration 0001; auth tests pass |
| 2 — OPD lifecycle | 6–9 | Patients/UHID/ABHA, appointments + slot blocks, `/opd` realtime, encounters/e-Rx, GST invoicing + payments | Flow 1 E2E green; doctor booking blocked at all 3 layers |
| 3 — SOS engine | 10–15 | Mobile app (duty, background location, dispatch, tracking, OTP, EMR), dispatch worker, wake-up pushes, masked calling | Flow 2–4 E2E on real devices (Android + iOS); accept-race test passes |
| 4 — Owner & money | 16–17 | Admin surfaces, pricing config, Razorpay Route + webhook ledger, command map | Flow 5 E2E; ledger reconciles to Razorpay to the paisa |
| 5 — Hardening | 18–19 | Attestation, load tests, DPDP audit, pen-test fixes, offline E2E | Flow 6 verified; k6 targets met |
| 6 — Migration & cutover | 20+ | ETL, dual-run rehearsal, cutover, legacy freeze | §14 checklist complete; 30-day MySQL archive window starts |

**Fallback (if greenfield is rejected):** strangler path — keep `skoracare_old` serving read traffic; stand up `apps/api` + PG alongside; move SOS dispatch first (it's the most spec-divergent module), then auth, then billing; MySQL stays system-of-record until Phase 6. Adds ~6–8 weeks and permanent dual-run risk; documented for completeness, not recommended.

---

## 17. Top Risks

| Risk | Mitigation |
|---|---|
| Background location reliability across OEM battery killers (Android) | Foreground service + persistent notification + battery-optimization exemption onboarding step; ping-gap detection re-prompts duty state |
| Header-based platform gate is spoofable until attestation ships | Phase 5 attestation is a hard commitment; until then, accept-rate monitoring + anomaly alerts on `source_platform` vs device registry |
| Razorpay Route KYC delays per clinic | Start KYC for pilot clinics in Phase 2, not Phase 4 |
| APNs critical-alert entitlement rejection | Ship default high-priority alerts first; critical entitlement is an upgrade, not a blocker |
| ETL data-quality surprises (legacy NULLs, collation) | Rehearse ETL twice on staging dumps before cutover (§14.4) |

---

*End of plan. Next step on approval: scaffold Phase 0 (monorepo + docker-compose + contracts skeleton).*



