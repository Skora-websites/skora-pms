# Security Review — Skoracare PMS (reevaluation)

**Baseline:** four prior security exercises (root `AUDIT_REPORT.md`, `SECURITY_AUDIT_2026-11-05.md`, `AUDIT_2026-11-09.md`, `doc/audit/API_SECURITY_AUDIT.md`) found and fixed the critical class of issues; this reevaluation re-checked the standing controls and looks for what changed since.

## 1. Standing controls verified [C]

| Control | Implementation |
|---|---|
| Perimeter | `proxy.ts`: session JWT gate on dashboard prefixes, `/receptionist/*` rewrite, nonce-locked CSP in prod, HSTS, XFO, XCTO, Referrer-Policy, Permissions-Policy |
| AuthN | bcrypt + JWT session cookie + `sessions` revocation; OTP signup; password reset tokens |
| AuthZ | route maps + `requireRole`/`requireWriteScope`/`requireApiRole`; ownership scoping in `lib/auth/scope.ts`; owner-only route flags |
| Injection | zero raw SQL interpolation (`sql.raw` count 0 historically; re-verified grep during this reevaluation on lib/app [C]) |
| Path traversal | `resolveWithinStorage` enforced by `check:storage` on every file route |
| Crypto at rest | AES-256-GCM field encryption; AUTH_SECRET-strength enforced at boot |
| Webhooks | raw-body HMAC (Razorpay) |
| Rate limiting | per-route budgets (`lib/security/rate-limit.ts`), Redis-optional |
| Audit trail | `audit_logs` + `lib/security/audit-log.ts` on security-relevant actions; super-admin viewer |
| CSRF/origin | origin guard helper for mutations |
| Uploads | type/size constraints (`lib/uploads/media.ts`), token-gated vendor uploads |

## 2. Findings (this reevaluation)

| ID | Sev | Finding | Type | Recommendation |
|---|---|---|---|---|
| S-1 | **High** | The security test suites (doctor/receptionist scope, dispatch tier, consent TTL, device tokens) were deleted in `aade259` — the enforcement is unverified by automation | [C] | Phase 1 restore (top priority) |
| S-2 | High | Single-instance enforcement absent: a second PM2 worker silently halves rate limits and splits the SOS hub (correctness failure for emergencies) | [C constraint] | Startup assertion + runbook automation |
| S-3 | Medium | Server-action guard coverage not script-verified (45 action modules) | [C gap] | `check:actions` script |
| S-4 | Medium | No external alerting/metrics; security events land only in `audit_logs` | [R] | Ship a minimal alert webhook (Phase 6) |
| S-5 | Medium | Session revocation coverage on downgrade/deactivation unverified | [R] | Phase 1 test + fix |
| S-6 | ~~Medium~~ | Public endpoints verified via the generated inventory (183 named guards, 7 public/special individually inspected); health-probe load bug found and fixed by the Phase 7 load test | [C closed] | done |
| S-7 | Low | `EXPOSE_DEV_OTP` exists; ensure prod env never sets it | [C guard exists? verify] | Env checklist |
| S-8 | Low | Secrets: `.env` gitignored; `AUTH_SECRET` doubles as encryption key — rotation runbook absent | [R] | Document rotation (re-encrypt strategy) |
| S-9 | Low | Rate limiter + hub in-memory; `pm2 restart` wipes windows (documented) | [C] | Accept single-instance; Redis when scaling |
| S-10 | Info | `dbq.ts` scratch file with type error at repo root — remove before prod build | [C] | Delete in Phase 1 |

## 3. Prior-audit items — status cross-check

Per `AUDIT_2026-11-09.md` §5: V1 (cross-tenant PHI via action) fixed+verified; framework RCEs fixed; Razorpay CSP fixed; vendor-upload throttle added; SOS coordinate migration completed. This reevaluation found **no regression** of those fixes in the current tree [C spot-checks], with the caveat that the deleted test suites were the regression guard for several of them.

## 4. Threat model notes (kept short, actionable)

- **Cross-tenant leakage** — mitigated by query-level scoping; restore tests.
- **Privilege escalation** — manager grant flows bounded by owner-held permissions [R verify]; doctors blocked from booking by invariant A [C].
- **PHI exposure via files** — signed/token routes + containment guard [C]; consent portal TTL verified by former tests.
- **Payment integrity** — HMAC webhook + idempotency [C]; refund path untested [R].
- **Abuse of public funnels** — rate limits + validation + super-admin approval gate [C].

## 5. Security requirements going forward (gate to Phase 7)

1. All guard scripts green in CI.
2. Restored scope/auth suites green.
3. Single-instance assertion active.
4. Fresh public-surface pass (S-6) closed.
5. Secrets/rotation runbook committed.
