# Database Architecture — Skoracare PMS

**Facts [C]:** MySQL/MariaDB · 84 tables (Drizzle `lib/db/schema.ts`, 2468 lines) · 43 ordered migrations in `drizzle/` · utf8mb4_uca1400_ai_ci normalization pass done · `scripts/check-db-schema.mjs` asserts drift · ordered runner with status.

## 1. Entity relationship diagram (logical spine)

```
users ──1:N── sessions, device_tokens, push_subscriptions
  │ role (users.role) + model_has_roles + model_has_permissions ── permissions (parent/child)
  │
  ├──1:1── businesses (owner_id)  ──1:N── business_clinics ──N:1── doctor_clinics (clinic entity)
  │                                            (clinic_id UNIQUE)
  ├──1:N── doctor_clinics (doctor's own clinic/practice)
  ├──1:N── clinic_doctors (membership)        ⚠ overlaps doctor_clinics — D2
  ├──1:N── clinic_managers / receptionist_clinics (staff assignments)
  └──1:N── vendors (doctor_id)                ⚠ doctor-scoped vs business money — D5

appointments ──0..1:1── consultations ──1:N── consultation_{symptoms,examinations,
                     diagnoses,medications,lab_tests,prescription_uploads}
appointments ──1:N── billings ──1:N── billing_line_items
payments ────────▶ ledger_transactions (owner split snapshot, commission_percent)
doctor_schedules (per doctor_clinic, weekday windows, is24) ── feeds slot engine
test_bookings ──1:N── test_booking_test ── tests (doctor catalog)
sos_requests ──1:N── sos_offers ──0..1── sos_cases (+sos_settings)
packages ──1:N── package_payments (Razorpay) ── entitlements
support_tickets ──1:N── support_ticket_messages
audit_logs (append-only) · notifications · chat_rooms/messages · favorites
CMS: landing_sections/items · blogs/blog_images · categories · leads · support_videos
masters: symptoms · examinations · diagnoses · medicines · tests(catalog? two tables) ⚠
business_registrations (public funnel) · mail_settings · company_settings · registration_otps
patient: patient_family_members · patient_vitals · patient_insurance_{policies,claims} ·
         prescription_refill_requests · medical_certificates · patient_messages
```

## 2. Findings

| # | Finding | Type | Recommendation |
|---|---|---|---|
| DB-1 | `doctor_clinics` (owner entity) + `clinic_doctors` (membership) [C] | ~~Ambiguity~~ **RESOLVED:** distinct roles (owner vs member), scope = members ∪ owners; documented in schema.ts | Keep both; no migration |
| DB-2 | Two "tests" concepts: `tests` (doctor catalog) vs `lab_tests` (master + consultation child) [C] | Naming/ownership confusion | Rename/clarify ownership in docs; optional table rename migration |
| DB-3 | `transactions` (legacy income/expense) parallel to `ledger_transactions` [C] | Duplicate money trail | D3 merge; freeze legacy rows |
| DB-4 | `vendors.doctor_id` doctor-scoped while vendor payments settle business bills [C] | Ownership mismatch | D5 |
| DB-5 | ~~`credit` dead enum value~~ **self-correction:** the credit workflow is implemented (collect-later flow) [C verified] | none | closed |
| DB-6 | ~~Retention uneven~~ **RESOLVED:** `scripts/rotate-audit-logs.mjs` + `scripts/prune-expired-auth.mjs` (sessions/OTPs/reset tokens/cache/failed jobs), both dry-run-default | Closed | — |
| DB-7 | `audit_logs` unbounded growth [C no pruning] | Ops risk | Partition/rotate strategy in Phase 3 |
| DB-8 | Appointment duplicate check is query-based; race window between check and insert for (doctor,date,time) [R] | Correctness under concurrency | Unique index or serialized insert within transaction |
| DB-9 | JSON-ish text columns (settings blobs) exist in settings tables [R] | Acceptable; document | — |
| DB-10 | Referential integrity: FKs systematic with explicit `onDelete` [C] | Good | Keep policy: cascade only within tenant subgraphs |
| DB-11 | Indexes: FK indexes systematic; composite indexes on hot paths (appointments doctor+date) present [C] | Good | EXPLAIN pass in Phase 6 to confirm |

## 3. Data ownership & isolation

- Tenant scoping is **query-level** (`lib/auth/scope.ts`), not row-level security; every scoped query joins through the caller's clinic set. Verified by the former scope test suites (deleted) → Phase 1 restores.
- PHI columns: AES-256-GCM at rest for sensitive fields (`lib/security/crypto.ts`) [C pattern]; key derived from `AUTH_SECRET` — rotation procedure must be documented [R].

## 4. Transaction management

- Multi-table writes wrapped in transactions in the actions that need them (staff creation, walk-in patient + appointment booking) [C verified Dec].
- Webhook fulfillment idempotent by order id [C].
- Gap: no explicit isolation-level policy doc; default REPEATABLE READ fine for scale.

## 5. Migration requirements (proposed, non-destructive)

| Migration | Purpose | Phase | Rollback |
|---|---|---|---|
| 0044 (proposed) | clinic-entity consolidation backfill (per D2 outcome) | 3 | additive columns + backfill; drop only after soak |
| 0045 (proposed) | ledger expense types + freeze `transactions` | 3 | additive |
| 0046 (proposed) | retention/cleanup job support (audit_logs archive table) | 3 | additive |
| 0047 (proposed) | unique index for appointment slot race (if feasible given schema) | 3 | drop index |

All subject to the repo rule: **no destructive database migrations without explicit owner approval.**

## 6. ERD maintenance

The authoritative ERD lives in this document (logical) + `lib/db/schema.ts` (physical). Recommend generating a diagram from the Drizzle schema in Phase 3 (script, no new deps) into `doc/reevaluation/database-erd.svg`.
