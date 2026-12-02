# ADR 001 — Runtime architecture: Next.js monolith on MySQL, SSE realtime, no BullMQ

**Status:** Accepted · **Date:** 2026-12-02 · **Deciders:** SkoraSoft engineering
**Supersedes:** the "MedSwift stack letter" in the product spec (§1 Tech Stack)

---

## Context

The MedSwift product spec asks for a three-repo monorepo (`apps/web` Next.js, `apps/mobile`
React Native, `apps/api` Fastify + Socket.io) on PostgreSQL 18 + PostGIS 3.5, Redis 8.10 with
Geo indexing and SETNX locks, and BullMQ 5 for dispatch cascade timers.

This codebase is a **single Next.js 16 application** — MySQL via Drizzle, Server Actions +
route handlers as the API, SSE (+ optional Redis pub/sub) for realtime, an Expo-shell mobile
client served by the `/api/mobile/**` namespace, and the SOS dispatch cascade implemented with
conditional-UPDATE atomic claims plus poll/cron sweeps.

Multiple spec-audit passes (see `doc/audit/MEDSWIFT_SPEC_AUDIT.md`) verified the **business
invariants and flows hold at all three enforcement layers** on this architecture. The question
this ADR answers: is the stack divergence a debt to repay, or a decision to record?

## Decision

**Keep the current architecture. Do not migrate to Postgres/PostGIS, Fastify/Socket.io, or
BullMQ.** Each deviation is a deliberate trade, recorded below with its trigger for reversal.

## The deviations, and why each one holds

### 1. MySQL instead of PostgreSQL 18 + PostGIS 3.5

- The deployment target (aapanel hosting, `scripts/deploy-aapanel.sh`) runs MySQL; the whole
  schema (35 migrations, collation-normalized, FK-integrity-checked by
  `scripts/check-db-schema.mjs`) is MySQL-native, including `ENUM` CHECK constraints that
  enforce the two product invariants (`booked_by_role`, `source_platform`).
- The geo workload (nearest-doctor discovery) is a **bounded full scan over on-duty doctors**
  with a haversine function (`lib/dispatch/geo.ts`) — correct and fast at the scale this product
  operates (hundreds of doctors per practice, not millions of rows).
- What would make us reverse this: >~1k concurrent on-duty doctors making discovery latency
  product-visible. The fix is **not** Postgres — it is a Redis Geo mirror on the hot path
  (`GEOADD` on ping, `GEOSEARCH` in discovery, MySQL stays the source of truth). Planned as P2.

### 2. Server Actions + route handlers instead of a separate Fastify API

- One deployable, one auth system (`lib/auth/*` guards shared by pages, actions and routes),
  one audit trail. A second API service would duplicate authorization, scoping and rate
  limiting with zero user-visible benefit at this scale.
- The mobile client is served by the dedicated `/api/mobile/**` namespace with its own
  envelope, CSRF guard and rate limits (`app/api/mobile/_helpers.ts`) — the seam a separate
  API would exist for already exists inside the monolith.
- What would make us reverse this: a second, non-Next consumer with independent scaling needs
  (e.g. a partner integration service), or Next.js server-action throughput becoming the
  bottleneck. Extract then — not before.

### 3. SSE + Redis pub/sub instead of Socket.io

- The realtime surface is small and one-directional (dispatch events to patient/doctor
  trackers): `lib/dispatch/hub.ts` broadcasts `sos:new / taken / cancelled / status`. SSE over
  plain HTTP needs no sticky sessions, no separate port, and survives proxies that break
  WebSocket upgrades.
- Cross-instance fan-out already works via Redis pub/sub with a documented failure mode
  (Redis outage degrades to local delivery + durable push, never to silence).
- What would make us reverse this: bidirectional client→server streams over the same socket
  (e.g. live chat during dispatch). The hub interface (`broadcastToPatient`,
  `announceSosToDoctors`) is the seam to swap behind.

### 4. Conditional-UPDATE claims + cron sweeps instead of Redis SETNX + BullMQ

- The SOS accept race is guarded by an atomic conditional UPDATE (`affectedRows === 1` wins,
  `lib/dispatch/actions.ts`) — transactional with MySQL, and strictly safer than a Redis lock
  because the lock and the state change are the *same write*. There is no lock to leak, no
  TTL to tune, no split-brain window.
- The dispatch cascade is offer-TTL escalation rounds advanced by the same conditional-UPDATE
  pattern, driven by poll paths and a cron sweep (`app/api/cron/expire-sos`) — no broker to
  operate, no job payloads to version.
- What would make us reverse this: fan-out work that is genuinely expensive per request
  (bulk SMS/WhatsApp fan-out, PDF batching) growing past what a minute-cron can drain. Add a
  queue **then**, likely BullMQ, behind the existing action seams.

### 5. Expo/Expo-push instead of raw FCM + APNs Critical Alerts

- `lib/push/native.ts` talks to the Expo push service, which fans out to FCM/APNs, and already
  sets the iOS critical-alert entitlement + bounded redelivery for emergency sends. No
  service-account key management, one API for both platforms.
- What would make us reverse this: needing FCM data-only payloads with custom
  background-handling semantics the Expo service cannot express.

## Consequences

- The spec's §1 "tech stack compliance" section is **closed as won't-fix by decision**; audits
  should score the stack rows against this ADR, not against the spec letter.
- The invariants (§2) and flows (§3) of the spec remain binding and are enforced — see the
  audit report's scorecard and invariant proofs.
- New contributors: when a spec review flags "missing PostGIS/Socket.io/BullMQ", link this ADR
  instead of opening a migration ticket.
- Reversal triggers above are the contract: when one fires, revisit **that** deviation only,
  behind the named seam — never a wholesale rewrite.

## References

- `doc/audit/MEDSWIFT_SPEC_AUDIT.md` — the audit that produced this decision (scorecard,
  invariant proofs, remediation log)
- `lib/dispatch/hub.ts` — SSE + Redis fan-out design notes
- `lib/dispatch/escalation.ts` — cascade concurrency design notes
- `app/api/mobile/_helpers.ts` — the mobile API seam
