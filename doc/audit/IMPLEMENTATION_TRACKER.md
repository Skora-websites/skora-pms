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

---

# Implementation Tracker — implement-secure-authentication-and-device-trust

Change: `implement-secure-authentication-and-device-trust` (OpenSpec, C:\skora-mobile\openspec)
Implemented: 2026-12-16. Repos touched: `skoracare_old` (backend/web) + `skora-mobile` (mobile client).

## Delivered

### Backend (skoracare_old)
- **Migration 0061** `drizzle/0061_session_lifecycle_device_trust.sql` — `sessions` gains
  `issued_at`, `absolute_expires_at`, `device_id`, `platform`; new `device_registrations` table
  (UNIQUE(user_id, device_id), `attestation_state` ENUM none/play_integrity/app_attest). Signed-BIGINT
  FK column (users.id is SIGNED). Applied 61/61, re-runnable (INFORMATION_SCHEMA-guarded DDL).
- **Session lifecycle** (`lib/auth/session.ts`): server-authoritative ABSOLUTE expiry enforced on the
  row (a token copy cannot outlive it); `sessionRowDecision` pure decision drives the read path;
  `rotateSession`(+Core) mints a fresh jti/row carrying the device binding and revokes the old in
  the same request; `sessionCookieOptions()` is the single source for cookie attributes.
- **Device trust layer** (`lib/auth/device-trust.ts`): `DEVICE_TRUST_MODE` off/audit/strict (DEFAULT
  audit — never locks a sideloaded install out of emergency care), trust level derived ONLY from the
  server-verified registration record (forged headers confer nothing), device-binding check on
  session presentation (strict refuses, audit/off log-downgrade), `registerDevice` idempotent per
  (user, device). SOS trigger gate rewritten to consult the layer (design D7).
- **Platform attestation** (`lib/integrations/device-attestation.ts`): Play Integrity + App Attest
  verifiers, env-gated OFF (`DEVICE_ATTEST_PLAY=1`/`DEVICE_ATTEST_APPLE=1`), Redis-cached fresh
  verdicts (1h), missing credentials degrade to `none` — never a hard failure.
- **New routes**: `GET/DELETE /api/mobile/session/sessions[/jti]` (account session list + user-scoped
  IDOR-safe revocation), `POST /api/mobile/devices/register` (idempotent), `POST
  /api/mobile/session/reauth` (password re-proof → session rotation, fresh cookie on the response).
  Login route opportunistically registers a device that sends its identity.
- **Contracts**: AccountSession, AccountSessionsResponse, SessionRevokeResponse,
  DeviceRegistrationResponse, DeviceTrustLevel in `packages/api-contracts`, synced to mobile.

### Mobile (skora-mobile)
- **Device registration** (4.1): login sends X-Device-ID and best-effort registers the stable
  per-install UUID; `src/api/sessions.ts` domain views.
- **Sensitive-op step-up** (4.2): `src/sensitive-ops-core.ts` (dependency-free gate ordering:
  biometric unlock → server reauth → rotated cookie persisted BEFORE proceeding) + RN binding;
  SENSITIVE_OPERATIONS = ["password-change"].
- **Safe logout** (4.3): best-effort server revoke, cookie + cached identity + per-account sync
  cursors cleared; offline EMR queue and offline write queue deliberately survive (spec).
- **Sessions screen** (4.4): `app/doctor/sessions.tsx` (list + revoke, current-device labeling) in
  the doctor shell; web equivalent `SessionsPanel` on the doctor profile page.
- **Offline EMR core** (6.2): `src/offline-emr-core.ts` dependency-free outbox semantics, unit-tested;
  `src/offline-emr.ts` is the SecureStore+api binding.

## Verification gates (final)

| Gate | Result |
| --- | --- |
| Backend `npx tsc --noEmit` | PASS |
| Backend `node scripts/run-tests.mjs` | 304 tests / 303 pass / 0 fail / 1 honest skip (baseline was 265) |
| Backend `check:actions` | 151 exported actions in 43 files, all guarded |
| Backend `check:api-inventory` | up to date (119 routes) |
| Backend `db:migrate` | 61/61 applied, no pending |
| Backend `check-db-schema` | all checks passed |
| Backend eslint | 0 errors |
| Mobile `npx tsc --noEmit` | PASS |
| Mobile `npm test` (incl. contract audit) | 41 pass / 0 fail (baseline was 33) |
| Mobile eslint | 0 errors |

## Known limitations (reported, not hidden)

1. **Manual device smoke not executed**: login → SOS trigger → logout on a real device build and the
   account-switch hand-test (task 4.3 note) require hardware not available in this session.
2. **Attestation verifiers OFF by default**: Play Integrity/App Attest need deployment credentials
   (GOOGLE_APPLICATION_CREDENTIALS / APPLE_APP_ATTEST_VALIDATE_URL); until provisioned, devices stay
   `none` and the audit-mode compatibility policy applies — by design.
3. **Web profile page for receptionists/admins**: the SessionsPanel was added to the doctor profile
   page; other shells reuse the same endpoints but no separate page was added.
4. **Route-level integration tests**: unchanged limitation — route modules cannot import under the
   runner; guard semantics pinned via source assertions + DB-backed tests + live-curl smoke.

---

# Implementation Tracker — implement-complete-rbac-and-tenant-isolation

Change: `implement-complete-rbac-and-tenant-isolation` (OpenSpec, C:\skora-mobile\openspec)
Implemented: 2026-12-15/16. Repos touched: `skoracare_old` (backend/web) + `skora-mobile` (mobile parity).
Commits: `7db03e4` (authz core + grants + me/permissions), `7102176` (RBAC enforcement + tenant isolation
across routes, services and CRUD), plus the grant-lifecycle/parity completion in this session.

## Delivered

- **Authz core** (`lib/authz/`): matrix (role × capability-area × operation for all six roles,
  mirrored from existing behavior), `authorize.ts` (decision API + caller context), `objects.ts`
  (per-entity ownership resolvers incl. caregiver/share edges), `http.ts` (`authorizeFloor` /
  `authorizeObject` request wrappers with fail-closed scope + audit), `scope.ts`, `fields.ts`
  (field-level redaction, AUTHZ_FIELD_DENIED), `route-map.ts` (all 123 routes classified; CI audit
  in enforce mode), `web.ts` (`webPermissionAnswer`/`webMay`), `probe-report.ts` (cross-boundary
  refusal series + probing heuristic).
- **Migration 0062** (`caregiver_grants`, `record_share_grants`) + **0063** (share grants gain the
  `pending_consent` state — a doctor's request is inert until the patient consents).
- **Grant lifecycle endpoints**: `/api/mobile/patient/caregivers` (patient self-service grant/list/
  immediate-revoke, idempotent) and `/api/mobile/record-shares` (doctor request → patient consent →
  active → expiry/revocation; party-scoped so the id space is not an oracle).
- **Enforcement wired across surfaces**: SOS lifecycle routes, documents/downloads, CRUD registry
  (every entity mapped to a capability area; can() intersects with the matrix; deny-by-default for
  undeclared entities; referenceRoleId PUT-immutable), consultation/prescription/refill/certificate
  write authority (certificate ISSUE endpoint narrowed to doctor-only — fixed a real gap), financial
  writes pinned to requireWriteScope, patient ownership predicates in-query on every id-addressed
  patient route.
- **UI parity**: mobile `src/api/permissions.ts` + `use-permissions.ts` (fail-closed) wired into the
  refills decision controls; web `webMay` wired into the doctor AND admin billing surfaces (edit/
  delete controls render from the server's answer); negative suite pins hidden-control-is-not-security.
- **Negative authorization suite**: `negative-authorization.test.ts` (13 DB-backed cases — structural
  floor, module gate, fail-closed normalization, patient ownership, staff scope, caregiver/share
  edges, clinical structure, SOS), `crud-escalation.test.ts`, `registry-matrix.test.ts`,
  `grant-lifecycle.test.ts`, `probe-report.test.ts`, `document-clearance`, `financial-authority`,
  `clinical-authority`, `authorize`, `matrix`, `objects`, `http`, `fields`, `scope`, `web-parity`.

## Verification gates (final)

| Gate | Result |
| --- | --- |
| Backend tsc / run-tests / check-actions / inventory / migrate / db-schema | PASS / 393 tests, 392 pass, 0 fail, 1 honest skip / 151 actions guarded / 123 routes / 63 migrations / PASS |
| Mobile tsc / tests / eslint | PASS / 41 pass, 0 fail / 0 errors |
| openspec validate | PASS (change + specs) |

## Known limitations (reported, not hidden)

1. **Manual smoke pending**: on-device exercise of the caregiver/share flows and the billing parity
   surfaces needs hardware/staging not available here.
2. **Share consent surface in the app**: the patient consent PATCH exists as an API; a dedicated
   share-decision screen in the patient shell is a follow-up UI task (the API is the contract).
3. **Matrix review before strict rollout**: the matrix mirrors current behavior; the owner should
   review the financial + clinical write cells (tasks.md 5.3 note) before tightening anything.
4. **Emergency cross-clinic grants**: the grant rows support basis='emergency' but no flow creates
   them yet — deliberately deferred until the operator defines the emergency-reading policy.

---

# Implementation Tracker — complete-web-ui-permission-parity (follow-up)

Change: `complete-web-ui-permission-parity` (skip_specs — completes the shipped ui-permission-parity
requirement; no spec-level behavior change). Implemented 2026-12-17. Backend-only.

## Delivered
- `webMay` wired into the remaining action-bearing doctor panels: income-expense (row actions +
  status select + category manager), test-bookings (row edit/delete + tests manager), follow-ups
  (flow actions degrade to contact-only; reminder actions), schedule (clinic card actions per-clinic
  owner + schedule authority), patients (export button + patient delete button), shop (add/edit/
  delete medicine), roles (role card actions + staff permission manager).
- Residue sweep: appointments rows were already permission-gated; chat edit/delete already gated by
  `m.isMine` + server senderId scoping; emergency panel has no write controls.
- Matrix accuracy fix surfaced by the sweep: `staff-admin` now carries module-gated doctor/
  receptionist cells (`roles-permissions`) mirroring the /doctor/roles reality; one escalation-test
  premise updated accordingly (patient has no staff-admin cell — the ceiling test now uses it).

## Gates
Backend tsc 0 · 393 tests / 392 pass / 0 fail / 1 skip · 151 actions guarded · 123 routes · CI pending push.

---

# Implementation Tracker — implement-secure-secrets-and-healthcare-data-protection

Change: `implement-secure-secrets-and-healthcare-data-protection` (OpenSpec root: skora-mobile).
Implemented 2026-12-17 across BOTH repositories.

## Delivered (backend — skoracare_old)
- Boot-time `validateEnv()` (lib/config.ts) wired into the instrumentation hook: enabled-feature
  credential pairs checked at startup, ALL problems named in one error (AUTH_SECRET, push token,
  AI TTS key shape + model list).
- TTS config moved server-side (AI_TTS_* block in lib/config; disabled by default until the
  operator provisions the credential).
- `POST /api/mobile/ai/tts` (125 routes): CSRF → session → matrix floor (schedule area) →
  validation seam → sliding-window burst bound (RATE_LIMIT.aiTts) → Redis daily quota
  (lib/security/quota.ts, fail-open) → bounded provider sweep with per-attempt AbortController
  timeout (lib/ai/tts-provider.ts). New error codes AI_QUOTA_EXCEEDED / AI_PROVIDER_UNAVAILABLE
  (contracts synced both repos; codes-parity green).
- Upload validation gate (lib/files/validate.ts): magic bytes decide, declared-vs-sniffed MIME
  contradiction refused, per-field size caps, hostile-PDF structure gate (no /JavaScript,
  /Launch, /OpenAction, /EmbeddedFile, truncated PDFs refused). Wired into consent-upload and
  patient documents write paths.
- Encryption at rest for medical categories (lib/files/encryption.ts + lib/security/file-key.ts,
  distinct HKDF purpose "file-encryption", mdoc1: versioned prefix): patient documents encrypt on
  write; the download route + consent bearer route decrypt transparently; legacy plaintext passes
  through (no data migration).
- Authenticated download route `GET /api/mobile/patient/documents/[id]/file` (the list route's
  fileUrl previously pointed at a DELETED route — downloads were broken): ownership before bytes,
  phi_read/authz_denied audit on every decision, containment, private/no-store.
- Short-lived signed URLs (lib/files/signed-url.ts, HMAC over doc+exp+caller, 5-min TTL): minted
  only for rows the list query already scoped to the caller; the file route re-proves caller
  liveness + own-row equality.
- Log redaction pass (lib/security/logger.ts): sensitive-key allowlist (otp/arrivalCode/token/
  password/...) + recursive object redaction + credential-shape scrub; correlation ids survive.
- Push payload allowlist (lib/notifications/payload-allowlist.ts) enforced at the sender
  chokepoints (web push + native push); SOS announcement copy no longer carries patient name or
  complaint text (two hub-announce test premises updated to the new contract).
- Secret scanning (scripts/scan-secrets.mjs, dependency-free, fake-entropy-aware) wired into CI
  in BOTH repos; mobile copy + npm run scan:secrets.
- docs/runbooks/credential-rotation.md: rotation = env change + restart, never automated;
  key-version convention; AUTH_SECRET exception documented.

## Delivered (mobile — skora-mobile)
- `src/voice-agent.ts` switched to the authenticated proxy (`skoracare.aiTts`); same briefing UX,
  structured refusals surface as the existing degraded state.
- `src/config.ts` Gemini key accessors + `EXPO_PUBLIC_GEMINI_API_KEY` + app.json extra gemini
  entries REMOVED — no provider credential in source, config, or release artifacts.
- Contract types synced (api-contracts.ts); src/__tests__/client-credential-hygiene.test.ts pins
  the absence (accessor, env, provider host, key header, app.json).

## Gates (this change)
Backend: tsc 0 · 443 tests / 442 pass / 0 fail / 1 skip · 151 actions guarded · 125 routes ·
storage-guard + permissions + api-inventory + db:migrate (none pending) + check-db-schema +
scan-secrets all green. Mobile: tsc 0 · 49 tests pass · eslint 0 errors · scan-secrets clean ·
api-contracts audit green.

## Manual / deferred
1. On-device smoke of the voice briefing via the proxy needs a device build (the degraded-state
   path is unchanged and tested at the unit level).
2. The AI TTS credential is NOT provisioned here — AI_TTS_ENABLED stays 0 until the operator
   sets AI_TTS_PROVIDER_KEY + AI_TTS_MODELS and flips the switch (boot validation enforces the
   pair). No production credential was rotated, created, or deleted in this change.
3. Signed-URL adoption beyond the documents list is per-surface (design open question).
