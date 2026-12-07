# Implementation Plan — Phased Roadmap (pending approval)

**Nothing below has been executed.** Decisions D1–D8 (see `prd.md` §5) gate the phases. Rule honored throughout: no destructive migrations, no deletion of modules/data without explicit approval, existing working functionality preserved.

## Decision list (approve first)

| # | Decision | Recommendation | Blocks |
|---|---|---|---|
| D1 | Test rebuild scope | option (b): unit + security + core flows | Phase 1 |
| D2 | Clinic-entity consolidation | analyze then consolidate on one table | Phase 2/3 |
| D3 | Income/expense merge into ledger | merge | Phase 4 |
| D4 | `credit` payment method | remove from enum unless a payer exists | Phase 4 |
| D5 | Vendor module | strip to payee records + fold upload into test-bookings | Phase 4 |
| D6 | Patient lab-test web booking | defer (mobile-only) | — |
| D7 | Shop/inventory | hide from nav pending product need | Phase 5 |
| D8 | Accountant/Nurse roles | remove from seed | Phase 2 |

---

## Phase 1 — Critical architecture & security corrections (P0)

**Goal:** restore the safety net and harden deployment truth.
- Rebuild `tests/` (helpers + L2 unit + L3 security suites) per `testing.md`; add `npm test`.
- Add `check:actions` guard script (A3).
- Single-instance startup assertion (A4) + deploy checklist automation.
- Remove root scratch (`dbq.ts`); verify `EXPOSE_DEV_OTP` unset in prod env checklist.
- Fresh public-surface security pass (S-6): verify/pay/consent/certificates/register-business.
- Fix README/docs claims (docs truth pass start).

*Affected:* `tests/**` (new), `scripts/check-actions.mjs`, `next.config`/boot, `README.md`, root audit files → `doc/audit/archive/`.
*Acceptance:* `npm test` green; all guards green; multi-process boot refuses; public routes pass reviewed checklist.
*Dependencies:* none. *Rollback:* tests are additive; assertion behind env flag.
*Estimate:* 3–5 sessions.

## Phase 2 — Business logic & hierarchy restructuring (P1)

- D2 analysis: usage audit of `clinic_doctors` vs `doctor_clinics` (queries + data counts) → consolidation design doc.
- D8: remove Accountant/Nurse from seed (idempotent), note in role docs.
- Verify grant-within-holdings in all staff/roles actions; session revocation on downgrade.
- Status-machine enforcement audit (appointment transitions) — align actions with `business-logic.md`.
- OTP/SMTP onboarding banner for unconfigured mail.

*Affected:* `scripts/seed.ts`, `app/admin/staff/*`, `app/doctor/roles/*`, session lib, super-admin businesses UI.
*Acceptance:* D2 design signed off; role catalogue == code roles; downgrade tests pass.
*Rollback:* seed changes idempotent-by-name; no data changes.

## Phase 3 — Database & backend improvements (P1)

- Migration 0044: clinic consolidation (as per D2 outcome) — additive + backfill + soak.
- Migration 0045: ledger expense types; freeze `transactions` (D3 backend half).
- Migration 0046: audit_logs archive/rotation.
- Appointment slot-race unique index (0047) if schema permits; else transactional insert hardening.
- EXPLAIN pass on hot queries; index additions as needed.
- Retention policy doc + job stubs (PHI classes).

*Acceptance:* `db:check` green after each migration; scoping suites still green; no destructive ops.
*Rollback:* each migration additive with documented down-path.

## Phase 4 — Module & workflow improvements (P1/P2)

- D3 UI completion: single Money section (billing + ledger expenses); retire legacy pages.
- D4: remove `credit` (or implement); D5: vendor simplification; D7: shop hidden.
- Notification trigger inventory + wiring gaps (W12).
- Chat lifecycle polish; registration-funnel SMTP banner; OTP resend UX pass.

*Acceptance:* no dead-ends in `workflows.md` re-audit; check:links green.

## Phase 5 — Frontend & UI/UX improvements (P2)

- IA cleanup per `design.md` (D7/D5 nav), Money section consolidation UI.
- Forms/tables/loading/empty/error sweep; a11y pass (labels, focus, contrast).
- Patient deep-links & sharing (records) — scoped, audited.

*Acceptance:* ux-flow review of five golden journeys; zero P1 UI defects.

## Phase 6 — Integration & performance optimization (P2)

- Mobile API triage (138 routes) → deprecation list; regenerate API inventory.
- Razorpay webhook runbook (replay tooling); cron monitoring hook.
- Caching review (beyond slots); SSE load test; export memory ceiling fix if needed.

*Acceptance:* p95 targets from `prd.md` NFRs verified on staging-like box.

## Phase 7 — Comprehensive testing & production readiness (gate)

- Full L2–L6 suites green in CI; load test SOS + booking.
- Security gate (security.md §5) signed.
- Runbook final: deploy, backup/restore drill, Redis cutover path, incident contacts.
- Go/no-go review against `project-audit.md` §8 gates.

---

## Risk & dependency map

| Risk | Mitigation |
|---|---|
| D2 migration touches the most-used join path | additive-first, soak, `db:check` + scope tests after each step |
| Restored tests may reveal latent scoping bugs | budget fix time inside Phase 1; treat as planned work |
| Ledger merge changes financial reports | parallel-run old vs new totals for one cycle before cutover |
| Owner availability for D1–D8 | phases 3+ can start only after D2–D5 answers; Phase 1 independent |

**Approval requested on:** the decision list, this phase structure, and permission to begin Phase 1.
