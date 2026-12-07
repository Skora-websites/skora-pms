# Project Audit — Skoracare PMS

**Date:** 2026-12-07 · Companion to `README.md` in this folder. Findings marked **[C]** = confirmed against source or the live dev DB; **[R]** = potential risk (reasoned, requires verification before acting).

## 1. Project understanding

- **Business objective:** give clinics a single system for the full visit lifecycle — booking → consultation → prescription → billing → owner revenue split — plus emergency dispatch and a patient-facing mobile app, sold as subscription packages to businesses (clinics).
- **Revenue model:** Razorpay subscription packages per business (`packages`, `package_payments`, `lib/packages/entitlements.ts`); the platform takes a configurable commission (`businesses.commission_percent`) on every paid bill, snapshotted into `ledger_transactions`.
- **Tenancy:** one business owner (`admin` role) owns `businesses`; each business operates one or more clinics; managers run assigned clinics; doctors practice at clinics; receptionists staff clinics; patients belong to the platform (not per-business).

### Implemented / partial / missing

| State | Features |
|---|---|
| Implemented (verified in fix sessions) | Auth+OTP, role panels & adaptive nav, appointments+slot board, consultations+e-prescription PDF, billing+GST+vendor pay+ledger split, follow-ups, schedules, staff/manager permissions, SOS dispatch (web+mobile), packages/Razorpay, support tickets, audit logs, public certificate verify, consent portal, business registration funnel, patient booking, clinical reference, blogs/landing CMS |
| Partial | Income/expense (legacy half-retired), vendor surface (upload-test only), shop, chat, telemedicine patient entry, lab-test patient booking (mobile API exists, web UI thin), notification wiring breadth |
| Missing / unknown | Automated tests (deleted), background job runner beyond cron/SOS expiry, data retention policy, multi-instance readiness, explicit patient-data retention/export (DPDP-style) features |

## 2. Documentation vs implementation inconsistencies [C]

1. README advertises `npm test`, `tests/`, and `doc/planning/DEPLOY_AND_MOBILE_PLAN.md §1.8`; the tree has **no tests dir, no test script**, and `doc/` (not `docs/`).
2. Root-level `AUDIT_REPORT.md` (claims "150/150 green") and `AUDIT_2026-11-09.md` describe fixes whose files were subsequently reorganized; they are historical records, not current state.
3. Seed creates **Accountant** and **Nurse** roles; no route, guard, or UI references them.
4. `lib/auth/user.ts` `UserRole` type lists 6 roles; the DB `roles` table can hold others (vendor is handled outside `UserRole`).

## 3. Business-logic findings (detail in `business-logic.md`)

- **[C] Appointment state machine** is coherent: `pending → confirmed → completed | cancelled | no_show`, with duplicate-booking guard, schedule-window validation, holiday advisory, slot cache invalidation on write.
- **[C] Billing** has three payment paths (counter, online via Razorpay, pay-to-vendor) reconciled into `ledger_transactions` with owner split; `credit` method exists in the enum but its workflow is undefined — flag for decision.
- **[C] Follow-up ownership** — after the Dec fix: owner doctor + reception create; doctors work the list.
- **[C] Registration funnel** — public submission → super-admin approve/reject → owner account minted with temp password; reject keeps the record for audit.
- **[R] Refunds/cancellation money flow** for online-paid bills: cancel-after-pay path is implemented but not exercised by tests (none exist).
- **[R] No-show fee / cancellation policy** pages exist in marketing; enforcement in booking is only the policy text.

## 4. Hierarchy findings (detail in `hierarchy.md`, matrix in `permissions.md`)

- **[C]** Owner/manager share one shell (`/admin`) with permission-adaptive nav; owner-only routes flagged `ownerOnly` and enforced server-side; `check:permissions` asserts coherence.
- **[C]** Doctor panel serves doctor + receptionist via URL-space rewrite; receptionist capabilities are grant-based (0039 + seed).
- **[C]** Manager permissions: module parents + action children (0040); `createManager` grants both.
- **[R]** Permission checks are string-based across ~45 action files; a lint-style guard exists for routes but not for actions (spot-verified only).

## 5. Gap analysis matrix

| Area | Existing implementation | Identified issue | Recommended solution | Priority | Impact |
|---|---|---|---|---|---|
| Verification | Suites deleted (`aade259`) [C] | Zero automated safety net on a PHI+payments app | Rebuild suites: auth/scope → booking → billing; CI gate | **P0** | High |
| Data model | `doctor_clinics` (owner entity) + `clinic_doctors` (membership) [C] | ~~Ambiguity~~ **RESOLVED in implementation:** distinct roles, scope = members ∪ owners, documented in schema — no merge | Keep; contract documented | closed | — |
| Finance | `transactions` (practice journal: payment events + expenses) + `ledger_transactions` (platform split) [C] | ~~Parallel trails~~ **RESOLVED:** distinct granularity/audience; two-ledger invariant documented — merging would break partial-payment history | No merge; invariant in schema.ts | closed | — |
| Roles | Accountant/Nurse seeded, unused [C] | ~~Dead roles~~ **RESOLVED: no longer seeded (D8)**; legacy rows stay protected as system roles | Done | closed | — |
| Deployment | Single-instance by design [C] | Nothing fails fast if a second PM2 worker starts | Startup assertion + deploy checklist automation | P1 | High |
| Email ops | `mail_settings` empty on fresh install [C] | OTP mail silently not configured | Onboarding checklist + super-admin banner when unconfigured | P2 | Medium |
| Mobile API | 138 routes [C] | Product-level surface review never done | Route-by-route triage; deprecate unused | P2 | Medium |
| Retention | No retention/soft-delete policy [C] | PHI growth unbounded; audit_logs unbounded | Retention job + index strategy | P2 | Medium |
| Docs | `doc/` vs `docs/`; stale root audits [C] | New contributors misled | Redirect/merge; keep this reevaluation as current truth | P3 | Low |
| Refund flows | Razorpay refunds on cancelled paid bills [R] | Possible money-state dead end | Trace + test the cancel-after-pay path | P1 | High |
| Shop/inventory | `clinic_assets`, asset_maintenance, shop UI [R] | Feature scope unclear, duplicated with test-bookings? | Product decision: build out or hide | P3 | Low |
| Chat | rooms + messages + user_chat_settings [C] | Lifecycle/notification gaps [R] | Audit thread in `design.md` | P3 | Low |

## 6. Module audit cards (condensed)

Each card: Purpose · Users · Value · Dependencies · Rules · Issues · Verdict.

1. **Appointments** — the operational core. Actor chain patient→reception/doctor/owner. Rules: schedule windows, duplicate guard, holiday advisory, slot cache. Issues: none open post-Dec fixes. **Retain.**
2. **Consultations** — clinical record per appointment; children tables for symptoms/exams/diagnoses/meds/lab; e-prescription PDF; AI scribe on mobile. Issues: PDF route auth verified; consent file flow via public portal. **Retain.**
3. **Billing & ledger** — bill lines, GST, payments (counter/online/vendor/credit), ledger split at payment, Excel export. Issues: `credit` workflow undefined [R]; legacy income overlap. **Improve.**
4. **Income/Expense (legacy)** — owner/manager/doctor pages now read-only income + active expenses. Issues: parallel to ledger. **Merge.**
5. **Test bookings** — lab test ordering per doctor catalog (`tests` table), reports upload. **Improve.**
6. **Home visits / Online consults** — appointment case types with dedicated queues. **Retain.**
7. **SOS dispatch** — request→offer→case lifecycle, SSE hub, ETA/ranking/expiry/escalation, OTP verify, pricing. Issues: in-memory hub scaling [C constraint]; load untested [R]. **Retain; load-test in Phase 7.**
8. **Packages** — plan purchase via Razorpay webhook; entitlements gate features. Issues: entitlement enforcement spread across features [R]. **Improve.**
9. **Shop** — `clinic_assets`, maintenance logs, shop UI in doctor/admin panels. **Decide.**
10. **Chat** — rooms across doctor/patient/owner. **Improve.**
11. **Support** — tickets from all roles → super-admin queue; verified Dec. **Retain.**
12. **Marketing/CMS** — landing sections, blogs, leads, contact, pricing. **Retain.**
13. **Business registration funnel** — public → approval. **Retain.**
14. **Reference / Consult-PDF / Certificates / Consent portal** — doctor utilities + public verification. **Retain.**
15. **Vendor** — vendors CRUD (doctor-scoped) + upload-test token page. **Decide.**
16. **Notifications/Push** — web-push + device tokens + notification center. **Improve** (wiring breadth).

## 7. Performance & scalability snapshot

- **[C]** Known good: 30s slot cache; L1/L2 holiday cache; index coverage on FKs is systematic in schema; Excel/PDF generation is request-scoped.
- **[R]** Unverified: EXPLAIN on the hot queries (patient appointments list, ledger aggregation, SOS feed); SSE fan-out ceiling; `exceljs` memory on large exports; `audit_logs` growth.
- **[C]** Scaling boundary: one Node process until Redis is enabled for limiter + hub (both code paths exist, Redis untested in prod).

## 8. Production readiness assessment

| Gate | Status |
|---|---|
| Security hardening | ✅ (4 audits + guard scripts), residual items in `security.md` |
| Automated tests | ❌ **absent** |
| Deploy runbook | ✅ `doc/planning/DEPLOY_AND_MOBILE_PLAN.md` |
| DB migration discipline | ✅ ordered runner + status + schema check |
| Ops monitoring | ⚠️ logger exists; no external alerting documented |
| Data lifecycle policy | ❌ |
| **Verdict** | **Not production-ready until Phase 1 (tests) and the single-instance guard land** |
