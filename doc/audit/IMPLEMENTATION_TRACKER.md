# Implementation Tracker — implement-core-architecture-and-api-improvements

Change: `implement-core-architecture-and-api-improvements` (OpenSpec, C:\skora-mobile\openspec)
Implemented: 2026-12-15/16. Repos touched: `skoracare_old` (backend/web) + `skora-mobile` (mobile contracts/client).

## Delivered

### Backend (skoracare_old)
- **HTTP kernel** `lib/api/error-codes.ts` (19 stable codes + status map) and `lib/api/http.ts`
  (`ApiError`, `withApi`, envelope `{error, code, requestId}`, CrudError/zod/dup-key/unknown mapping,
  correlation-id echo).
- **Correlation ids**: `proxy.ts` issues/propagates `X-Request-Id` for `/api/**` and echoes it;
  `lib/security/logger.ts` documents the `requestId` log field (proxy + route logs join on one id).
- **Validation seam** `lib/api/validate.ts` (`parseBody`/`parseQuery` → typed, uniform
  `VALIDATION_FAILED` 400 with field details).
- **Domain layer** `lib/domains/{sos,appointments,billing,certificates,patient-records,chat}/` —
  sos/appointments/billing/patient-records as typed facades over the owning actions/queries; chat
  (room resolution + message shaping + send) and certificates (issuance + reads) genuinely
  extracted from duplicated route code.
- **Sensitive-write restrictions**: nine entities narrowed read-only in `lib/crud/registry.ts`
  (6 consultation children, patientVitals, patientMessages, medicalCertificates,
  billingLineItems, ledgerTransactions, transactions) — zero generic-write callers verified in
  `doc/audit/CRUD_WRITE_INVENTORY.md`; `medicines` keeps CRUD (real callers: web admin shop).
- **Idempotency**: migration 0059 `idempotency_keys` (UNIQUE(actor,endpoint,key), 24 h expiry);
  kernel helper `withIdempotency` (replay verbatim; payload mismatch → 409
  IDEMPOTENCY_CONFLICT; failed first attempt frees the row); cron prune wired into
  `/api/cron/expire-sos`; applied route-level to SOS trigger + appointment booking.
- **Pagination**: `lib/api/pagination.ts` keyset cursor helper (opaque versioned cursors, invalid
  cursor → 400); applied to patient/doctor notifications, both SOS histories, support tickets,
  and an `?after=` catch-up mode on both chat routes; audit-log query gained an additive cursor
  mode. Mobile chat screens poll catch-up pages and merge.
- **DB integrity**: migration 0060 (billings.appointment_id FK; messages(chat_room_id,timestamp),
  sos_requests(status,lat,lng), audit_logs(user_id,created_at) indexes; collation correction of
  0059 to the schema-standard utf8mb4_uca1400_ai_ci). Conflict queries all CLEAN (0060 header).
  `isDupKey` now unwraps drizzle's error chain (errno 1062 detection actually works through the
  wrapper) → kernel maps dup keys to 409 CONFLICT.
- **Transactions**: acceptSos (claim+offers+case in one commit; claim keeps affectedRows
  semantics), completeSos (case+request), billSosCase (bill+link); createBill/updateBill verified
  already transactional. Certificate route no longer fabricates documents on DB failure.
- **Contracts**: `packages/api-contracts` extended (ERROR_CODES, ApiErrorBody, PageMeta,
  CursorMeta, SOS/appointments/billing response types) + parity test locking it to the backend
  registry; synced to mobile (`npm run sync:contracts`, `--check` green).

### Mobile (skora-mobile)
- `src/api.ts` split: `src/api/client.ts` (transport: envelope/error codes/requestId echo,
  idempotency-key retention, device attestation), `src/api/endpoints.ts` (typed surface),
  per-domain views (`sos/appointments/billing/records/chat/notifications/home.ts`), `src/api.ts`
  as a composition barrel — zero screen import churn.
- Envelope parser (`src/api-envelope.ts`) handles `code`+`requestId`; unknown codes fall back to
  the human message (5 new contract tests; 33 total green).
- Chat screens consume cursor catch-up (`?after=` + `meta`); SOS trigger and booking send
  stable-per-intent `Idempotency-Key`s.

## Verification gates (final)

| Gate | Result |
| --- | --- |
| Backend `npx tsc --noEmit` | PASS |
| Backend `node scripts/run-tests.mjs` | 265 pass / 0 fail / 1 honest skip (baseline was 226) |
| Backend `check:api-inventory` | up to date (115 routes) |
| Backend `db:migrate` + status | 60/60 applied |
| Backend `check-db-schema` | all checks passed |
| Backend eslint | 0 errors (warnings-only baseline policy) |
| Mobile `npx tsc --noEmit` | PASS |
| Mobile `npm test` (incl. contract audit) | 33 pass / 0 fail (baseline was 28) |
| Mobile eslint | 0 errors |

## Known limitations (reported, not hidden)

1. **Billing-create idempotency**: no API route exists for billing creation (web-only server
   action `createBill`; the mobile billing surface is read-only). The `withIdempotency` seam is
   ready the moment a route exists. Package orders already have idempotency via Razorpay orderId.
2. **Trigger-privilege test skip**: the acceptSos failure-injection test uses a test-scoped DB
   trigger and skips where the connection lacks TRIGGER privilege (local CI connection). The
   commit-atomicity and single-winner tests pass unconditionally.
3. **Route-level integration tests**: route modules cannot be imported under this runner
   (`--conditions react-server` + next/server — documented in `app/api/__tests__/shule-doctors.test.ts`);
   envelope behavior is covered at kernel level plus live curl verification (auth + validation
   envelopes + X-Request-Id echo confirmed against a running dev server).
4. **Timestamp lint warnings**: the new no-restricted-syntax rule flags 84 pre-migration
   `new Date()` sites (warnings-only by design) — the incremental migration surface.
5. **SOS lifecycle smoke on staging**: not executed — no staging access from this session. The
   lifecycle is covered by the dispatch test suites; a manual smoke remains recommended before
   deploy.
