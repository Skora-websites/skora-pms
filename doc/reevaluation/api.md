# API Architecture — Skoracare PMS

## 1. Surface inventory [C]

| Surface | Count | Consumers |
|---|---|---|
| `app/api/mobile/**` | 138 routes | Expo RN app (separate repo) |
| `app/api/*` (web + integrations + cron + packages + public) | ~45 routes | web pages, cron, Razorpay, public verify/pay |
| Server Actions | 45 `actions.ts` modules | all web panels |

Convention (README-accurate, verified): `parse → guard → delegate → envelope`. Mobile routes delegate authorization to `lib/auth/*` — no second implementation [C].

## 2. Auth & session on the API

- Cookie-JWT sessions for web + mobile (shared secret, revocable via `sessions`).
- `requireApiRole([...])` on every route [C pattern]; returns 401/403 JSON.
- Razorpay webhook: raw-body HMAC verification [C].
- Public routes (`verify`, `pay/bill`, consent portal, certificates): rate-limited, token/code-scoped, no PII beyond necessity [R verify each].

## 3. Endpoint families (mobile)

- **session/device** — token exchange, device tokens, push subscriptions
- **patient/** — home, doctors, slots, appointments(+cancel/reschedule/consent), bills(+checkout/verify), prescriptions(+refills), records/documents, vitals, family, insurance, lab-tests(+book), test-reports(+biomarkers), chat, sos (trigger/status/location/pricing/call), follow-ups, vaccinations, articles, notifications, queue
- **doctor/** — home, appointments(+status/consent), consultations(+ai-scribe/whatsapp), patients(+documents/vitals), schedule(+manage), billing, earnings, chat, follow-ups, shop, sos (feed/accept/arrived/complete/…), templates, certificates, signature, clock, staff, queue call-next, reviews, refills
- **admin/** — home, appointments, patients, billing, expenses, income-expense, attendance, assets, staff, managers, clinics, schedule, consultations, pharmacy, vendors, reconciliation, chat, notifications, support, business-settings
- **super/** — businesses, clinics, doctors, users, masters, payments, stats, audit-logs, support
- **emergency/** — availability, requests lifecycle (accept/decline/arrived/case/complete/verify-otp/rating/location/cancel)

## 4. Consistency assessment

| Aspect | Status |
|---|---|
| Envelope shape | bare JSON for web, enveloped for mobile helpers [C] |
| Error contract | `{ error }` for web; helper envelope for mobile [C] |
| Validation | Zod schemas shared with actions (`lib/validation`) [C] |
| Drift control | shared `lib/queries` + slot engine single-source comment [C] |
| Versioning | none — additive-only policy documented [C] |
| Deprecation | none needed yet; mobile surface triage pending (P2) |

## 5. Gaps & recommendations

1. **DONE** — `API_INVENTORY.md` regenerated from the route tree by `scripts/generate-api-inventory.mjs` (190 routes; 183 with named guards; 7 verified public/special: consent slug bearer-token, public articles, Razorpay webhook HMAC, public certificate code, session login, bill verify via gateway, public file). `check:api-inventory` fails CI when stale.
2. **[C]** `MOBILE_API_LIMIT` eslint warning in `app/api/mobile/_helpers.ts` — resolve during Phase 6.
3. **DONE** — rate-limit budget review (reevaluation follow-up): every auth-ish surface is throttled and verified — login 5/email/15min + 20/IP/15min (web AND `mobile/session`, reset on success), signup-OTP send 3/hr/email, OTP verify 10/10min, password reset 3/hr/email, consent 10/hr/slug, demo 5/hr, business registration 3/hr/email, vendor upload 20/hr/IP, chat poll 30/min, SOS 1/min, guard-level API 300/min/user (inside `requireApiRole`), mobile namespace 300/min/user. Fail-open on Redis outage and on unresolvable IP (documented DoS rationale). No gaps found.
4. **DONE** — mobile triage executed against `C:\skora-mobile`: **79 of 187 routes referenced by the app; 57 mobile routes unreferenced** (whole `admin`/`super` namespaces = 33, a parallel `emergency/requests` SOS lifecycle = 11, scattered stubs/patient-gaps = 13). Classification + decisions D9–D11 in `mobile-triage.md`. No routes were removed.
5. **[R]** OpenAPI/contract doc for the RN team — the generated route table covers the need; no framework adopted.

## 6. Server Actions as "internal API"

- Every action re-guards (`requireRole`/`requireWriteScope`) — frontend gating is never trusted [C].
- Known former critical (unguarded exported action) fixed and re-verified in AUDIT_2026-11-09 [C].
- **Recommendation (A3):** `check:actions` guard script asserting each exported action begins with a guard call.

## 7. Webhook & background endpoints

| Endpoint | Purpose | Reliability |
|---|---|---|
| `app/api/packages/webhook` | Razorpay fulfillment | HMAC + idempotency [C]; no DLQ [R] |
| `app/api/cron/expire-sos` | SOS expiry sweep | external cron documented [C]; monitoring absent [R] |
| `app/api/health`, `integrations/health` | uptime probes | present [C] |

## 8. Performance notes

- [C] Slot cache removes repeat schedule reads + holiday API calls.
- [R] EXPLAIN pass pending on hot list endpoints (Phase 6); prior `API_PERFORMANCE_REPORT.md` is historical.
- [R] SSE fan-out is single-process; Redis bridge exists for scale-out.
