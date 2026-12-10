# Skoracare PMS — Complete Project Reevaluation

> **Update 2026-12-09:** the two architecture findings below are resolved — the test
> suite is restored (`npm test`, 199/199 passing) and the clinic-entity ambiguity was
> closed by design decision D2 (`doctor_clinics` IS the clinic; membership lives in
> `clinic_doctors`; scope = members ∪ owners). The current super-admin slice, including
> the staff-anchoring fix and the remaining scope inconsistency, lives in
> [`super-admin-audit-2026-12-09.md`](./super-admin-audit-2026-12-09.md).

**Date:** 2026-12-07 · **Method:** full-tree inspection (722 tracked files, ~82k LOC, 84 tables, 43 migrations, 45 server-action modules, ~140 API routes) cross-checked against `doc/planning/*`, the three prior audits (`AUDIT_REPORT.md`, `SECURITY_AUDIT_2026-11-05.md`, `AUDIT_2026-11-09.md`) and four completed fix sessions (findings 1–8 + three dashboard audits). No source code was modified. Every finding below is marked **Confirmed** (verified against source or live dev DB) or **Risk** (reasoned, not yet proven).

---

## 1. Executive assessment

**What this project is.** A multi-tenant clinic management system (PMS): a Next.js 16 web app with five role panels (Super Admin, Business Owner + Manager at `/admin`, Doctor/Receptionist at `/doctor`, Patient at `/patient`), a large JSON API for a React Native client (`/api/mobile/**`, 138 routes), an Uber-style emergency (SOS) dispatch engine with SSE, Razorpay-backed subscription packages, public certificate verification, a consent portal, and a public business-registration funnel.

**Overall verdict: architecturally sound, operationally strong, verification-broken, documentation-drifting.**

| Dimension | Grade | One-line justification |
|---|---|---|
| Architecture & layering | **A−** | Genuinely clean layering (`app/api` thin adapters → `lib/queries` data → `lib/auth` guards); one known clinic-entity ambiguity (§ DB). |
| Security posture | **A−** | Nonce-locked CSP, parameterized SQL throughout, path-containment CI guard, AES-256-GCM at rest, per-route auth verified by 4 prior audits; residual risks listed in `security.md`. |
| Business logic | **B** | Core flows (booking → consultation → prescription → billing → ledger split) are coherent; legacy income/expense vs billing overlap and doctor-scoped vendors are structural inconsistencies. |
| UX / IA | **B+** | Four role shells with permission-adaptive nav; the Dec 2026 audit rounds fixed the worst dead-ends; remaining issues listed in `design.md`. |
| **Verification** | **D** | **The entire test suite was deliberately deleted** (commit `aade259`); README still advertises `npm test` and "150/150 green". This is the single largest production-readiness risk. |
| Documentation | **B−** | `doc/planning/*` is strong but stale in places (`docs/` vs `doc/` path mismatch, ROLE_MODEL_PLAN references, README claims removed things). This reevaluation supersedes those deltas. |

**The three decisions this reevaluation asks of the owner (details in `implementation-plan.md`):**

1. **Restore the verification layer (P0).** Rebuild the deleted test suites — security scoping tests first. No further feature work should outrank this.
2. **Resolve the clinic-entity ambiguity (P1).** `doctor_clinics` doubles as both "clinic location" and "doctor membership", with a parallel `clinic_doctors` table. One must become the single source of truth.
3. **Retire or finish the legacy income/expense module (P1).** It now duplicates the billing ledger; the Dec 2026 work made it read-only for income but the write path for expenses remains a parallel money trail to `ledger_transactions`.

Everything else is refinement, not restructuring.

---

## 2. Existing architecture & hierarchy (as-found)

```
proxy.ts (Next 16 middleware)      session gate · /receptionist/* rewrite · CSP/HSTS headers
app/(auth)            login · signup+OTP · forgot/reset password
app/(marketing)       landing · pricing · blog · contact · register-business · my-consent portal · policies
app/super-admin       businesses · clinics · doctors · users · masters · categories · blogs · payments ·
                      email-setup · settings · audit-logs · support · landing CMS
app/admin             (owner + manager, role-adaptive) appointments · consultations · patients · billing ·
                      schedule · staff · managers · clinics · follow-ups · income-expense · test-bookings ·
                      home-visits · online-consultations · shop · chat · support · settings · notifications
app/doctor            appointments(+book) · consultations · patients · billing · schedule · follow-ups ·
                      staff · roles · income-expense · test-bookings · home-visits · online-consultations ·
                      reference · consult-pdf · emergency · shop · chat · support · profile · settings
app/patient           dashboard · find-doctor · appointments(+book) · prescriptions · records · bills ·
                      test-reports · telemedicine · emergency · notifications
app/vendor            upload-test only (token-gated)
app/verify            public certificate verification
app/pay/bill          public bill payment
app/api/**            ~140 routes: web helpers + 138-route mobile namespace + cron + packages/webhook
lib/                  queries (14) · auth (13) · dispatch (10) · security (7) · packages (5) · billing ·
                      uploads · files · mail · push · notifications · ai (scribe) · integrations
drizzle/              43 ordered SQL migrations (0039–0043 from the Dec 2026 rounds)
scripts/              migrate · seed · db:check · check:storage · check:permissions · check:links · deploy
```

**Data model spine:** `businesses (owner) → business_clinics → doctor_clinics (clinic entity) → clinic_doctors / clinic_managers / receptionist_clinics` · `users` carry one `role` + spatie-style `model_has_roles`/`model_has_permissions` · clinical spine `appointments → consultations (+ symptoms/examinations/diagnoses/medications/lab_tests children) → prescriptions/billings → ledger_transactions (owner split)` · `sos_requests → sos_offers → sos_cases`.

---

## 3. Principal problems found (summary — full detail in the linked docs)

| # | Area | Finding | Severity | Doc |
|---|---|---|---|---|
| 1 | Verification | Test suite deleted in `aade259`; `npm test` script absent; README/audit docs claim a green 150-test suite | **P0** | testing.md |
| 2 | Data model | `doctor_clinics` vs `clinic_doctors` overlapping entities; clinic identity ambiguous | P1 | database.md |
| 3 | Finance | Legacy income/expense (`transactions`) runs parallel to billing ledger (`ledger_transactions`); vendor model is doctor-scoped while money is business-scoped | P1 | business-logic.md |
| 4 | Roles | DB role catalogue (Accountant, Nurse) has zero code surface; `UserRole` type omits vendor/accountant/nurse; manager grants grew by accretion (0040) | P1 | hierarchy.md, permissions.md |
| 5 | Deployment | Single-instance constraint (in-memory rate limiter + SOS hub) is documented but enforced nowhere; Redis path exists untested in prod | P1 | architecture.md |
| 6 | Operations | `mail_settings` empty by default → OTP/auth email silently non-functional on fresh installs until configured | P2 | business-logic.md |
| 7 | Mobile parity | 138 mobile routes mirror web actions; drift risk is mitigated by shared `lib/*` but surface area is unreviewed as a product (which mobile features are actually shipped?) | P2 | api.md |
| 8 | Docs | `README` references `docs/planning/*` but tree has `doc/`; audit docs at root are stale snapshots | P3 | project-audit.md |
| 9 | UX | Residual findings from the Dec 2026 rounds: patient telemedicine/test-report entry points, shop module purpose, chat room lifecycle | P2 | design.md |
| 10 | Data lifecycle | Soft-delete/retention policy uneven (`is_active` flags vs hard deletes); audit_logs growth unbounded | P2 | database.md |

Confirmed vs risk split, per-area prioritized tables, and the full gap matrix are in `project-audit.md` §5.

---

## 4. Module classification (summary)

| Module | Users | Verdict | Rationale |
|---|---|---|---|
| Appointments (all tiers) | patient, reception, doctor, owner | **Retain + Improve** | Core loop; Dec fixes landed; slot board now single-source |
| Consultations & prescriptions | doctor, (owner view) | **Retain + Improve** | Clinical spine; Add Prescription discoverability fixed |
| Billing + ledger | owner, manager, doctor | **Retain + Improve** | GST + vendor pay + commission split working; UI consolidation pending |
| Income/Expense (legacy) | owner, manager, accountant | **Merge → billing/ledger** | Parallel money trail; keep history read-only |
| Test bookings / lab | doctor, reception, patient | **Improve** | Functioning but thin; patient lab-test API exists unmerged into web UI |
| Home visits / Online consults | doctor, reception, patient | **Retain** | Distinct visit types, shared spine |
| Follow-ups | owner, reception (+doctor read) | **Retain** | Ownership clarified in Dec audit |
| SOS / Emergency dispatch | patient, doctor, cron | **Retain** | Most engineered subsystem; needs load test + Redis decision |
| Shop / inventory | doctor, owner | **Redesign decision needed** | Purpose unclear; vendor upload-test is the only vendor surface |
| Chat | doctor, patient, owner | **Improve** | Room lifecycle + notification wiring unclear |
| Packages / subscriptions | super admin, owner | **Retain + Improve** | Razorpay live; entitlement checks scattered |
| Blogs / landing CMS / leads | super admin | **Retain** | Marketing layer, low risk |
| Register business (new) | public → super admin | **Retain** | Approval flow mints owners; verified |
| Reference (clinical) | doctor | **Retain** | Redesigned Dec 2026 |
| Support tickets | all + super admin | **Retain** | Cross-tier flow verified |
| Vendor panel | vendor | **Decide: build or remove** | One token-gated upload page; vendors table is doctor-scoped |

Full per-module audit cards: `project-audit.md` §6.

---

## 5. What the seven phases would do (summary)

| Phase | Focus | Headline outcomes |
|---|---|---|
| 1 | Critical security & verification | Rebuild test suites (scoping first); confirm Redis-or-single-instance guard; secrets/rotation check |
| 2 | Business logic & hierarchy | Clinic-entity resolution; role catalogue cleanup; status-machine documentation enforced by code |
| 3 | Database & backend | Migration(s) for clinic model decision; ledger consolidation; index audit; retention jobs |
| 4 | Modules & workflows | Income/expense merge; vendor decision; shop decision; dead-end workflow removal |
| 5 | Frontend & UX | IA cleanup per `design.md`; form/table consistency; empty/error state pass |
| 6 | Integration & performance | Mobile API review; caching; query EXPLAIN pass; webhook reliability |
| 7 | Testing & production readiness | Full regression; load test; runbook; go-live gate |

Each phase's dependencies, acceptance criteria and rollback strategy: `implementation-plan.md`.

---

## 6. Reading order

1. `project-audit.md` — assessment + gap matrix + module cards
2. `implementation-plan.md` — the decision list and phases
3. `security.md` · `testing.md` — the two P0/P1 risk documents
4. `hierarchy.md` · `permissions.md` — role model
5. `business-logic.md` · `workflows.md` — rules and journeys
6. `database.md` · `api.md` · `architecture.md` · `design.md` · `prd.md`

**STATUS: implemented (2026-12-07).** All approved phases are done and pushed — decisions D1–D8 resolved, test suite restored (199 green), five guard scripts, CI gates the deploy on all of them. The as-built deltas are recorded in `implementation-plan.md` §completion. Remaining open items: product-decision backlog (D9–D11 in `mobile-triage.md`, UX items in `design.md`) and the production reconciliation step in `doc/deployment/`.
