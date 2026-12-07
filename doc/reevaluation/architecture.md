# System Architecture — Skoracare PMS (reevaluated)

## 1. Runtime stack (as-found, all [C])

- **Web:** Next.js 16.3 App Router, React 19, TypeScript 5, Tailwind 4. Server Components for reads, Server Actions for writes (45 `actions.ts` modules), thin Route Handlers for APIs.
- **Data:** MySQL (MariaDB 11.8 in dev) via Drizzle ORM + mysql2; 84 tables; 43 ordered SQL migrations run by `scripts/migrate.ts`; schema asserted by `scripts/check-db-schema.mjs`.
- **Auth:** JWT session cookie (jose) + `sessions` table for revocation; bcrypt passwords; OTP via `registration_otps`; optional API tokens (`lib/auth/api-token.ts`).
- **Security infra:** `proxy.ts` middleware (session gate, receptionist rewrite, CSP/HSTS), `lib/security/*` (rate limit w/ optional Redis, CSRF/origin, crypto AES-256-GCM, audit log, logger, IP).
- **Realtime:** SSE hub for SOS dispatch (`lib/dispatch/hub.ts`, `globalThis`-stored).
- **Integrations:** Razorpay (packages + bill checkout), web-push, Europe PMC/OpenAlex/Open Food Facts (reference), holiday/geocode/pincode public APIs, SMTP.
- **Mobile:** Expo RN app (separate repo) consumes `/api/mobile/**` (138 routes) — additive namespace reusing the same guards.

## 2. Layering rules (enforced by convention + check scripts)

```
proxy.ts ──────────── perimeter (session, headers, URL-space)
app/**/page.tsx ──── RSC reads via lib/queries only
app/**/actions.ts ── guards (requireRole/requireWriteScope) → lib/queries/lib/actions
app/api/**/route.ts ─ parse → guard → delegate → envelope (no business rules inline)
lib/queries/** ────── all SQL; no cookies(), no HTTP
lib/auth/** ───────── guards, scopes, permissions; no business rules
components/** ─────── presentation; server actions imported by name
```

Guardrails: `check:permissions` (route↔permission coherence), `check:storage` (path containment), `check:links` (cross-shell link translation). **Gap: no equivalent guard for server-action permission strings [C].**

## 3. Multi-tenancy model

```
users (role: super_admin | admin | manager | doctor | receptionist | patient)
businesses ── ownerId → users (the admin/owner)
business_clinics (clinic_id UNIQUE) ── clinicId → doctor_clinics   ← the "clinic" entity
doctor_clinics ── a doctor's clinic location + the doctor's own practice
clinic_doctors ── doctor membership rows (overlap risk — decision D2)
clinic_managers / receptionist_clinics ── staff assignments per clinic
```

Every data-scoped query resolves the caller's clinic set through `lib/auth/scope.ts` (owner ⇒ all business clinics; manager ⇒ assigned; doctor ⇒ own + memberships; receptionist ⇒ assigned). Tenant isolation is enforced at query level, verified by the former (deleted) scope test suites — one more reason Phase 1 restores them first.

## 4. Key subsystem designs

- **Slot engine** (`lib/queries/available-slots.ts`): schedule windows → 30-min candidates; booked set; today-past filter applied post-cache; `getAvailableSlots` (free list, mobile+web) and `getSlotBoard` (full board for patient UI, Dec 2026). 30s memo per (doctor,date); `invalidateSlotCache()` on writes.
- **Dispatch engine** (`lib/dispatch/*`): request → geo discovery → ranked offers → accept/decline → case with OTP verify + status stream; expiry cron `app/api/cron/expire-sos`; in-memory hub, Redis bridge coded behind `REDIS_URL`.
- **Money**: `billings` + `billing_line_items` → on payment `ledger_transactions` rows snapshot `commission_percent`; GST snapshot from business; `lib/billing/ledger.ts` + `gst.ts` centralize rules.
- **Packages**: Razorpay order → webhook (raw-body HMAC) → `package_payments` → entitlements consulted by features.

## 5. Deployment topology & the single-instance constraint

Target: one aaPanel box, nginx → PM2 (one process) → MariaDB. Two in-memory subsystems make horizontal scaling unsafe today: the rate limiter and the SOS hub. `REDIS_URL` switches both to shared backends (Lua sliding window + pub/sub bridge) — **implemented but never exercised in production [R]**.

**Recommended guard (Phase 1):** startup assertion that refuses `pm2 -i >1`-style multi-process (env flag acknowledgment) + deploy checklist step; treat as a P1 correctness item, not performance.

## 6. Failure modes & resilience

| Concern | Mechanism | Gap |
|---|---|---|
| Email outages | `sendMailDetailed` with 20s socket timeout + reason codes; OTP invalidated only after successful delivery | no retry queue [R] |
| Webhook reliability | raw-body HMAC verify; idempotency by order id [C] | no DLQ/replay tooling [R] |
| Cron | SOS expiry via external cron hitting route | single cron documented; monitoring absent [R] |
| DB migrations | ordered runner, status command, non-destructive policy | destructive ops only via reviewed migration files |
| Observability | `lib/security/logger.ts` structured logs | no external alerting/metrics [R] |

## 7. Proposed (not implemented) architecture changes

None structural. The architecture survives reevaluation; changes are **inside** the layers:

1. **A1 — Clinic-entity consolidation (D2).** Either promote `doctor_clinics` to the sole clinic entity and fold `clinic_doctors` memberships into it, or introduce a first-class `clinics` table. Decision after a data audit of both tables' real usage (Phase 2 analysis, Phase 3 migration).
2. **A2 — Ledger consolidation (D3).** Expense writes move to `ledger_transactions` (typed entries); `transactions` becomes a frozen archive.
3. **A3 — Action-permission guard.** A `check:actions` script parsing all `actions.ts` for a `require*` call, mirroring `check:permissions`.
4. **A4 — Startup single-instance assertion** (§5).
5. **A5 — Docs relocation** to the canonical `doc/` tree; root audit files moved to `doc/audit/archive/`.

## 8. Technology additions policy

**None proposed.** The stack is sufficient; the Redis path already exists for the one scaling need. Adding queues/ORM changes/microservices would be premature overengineering for a single-box deployment.
