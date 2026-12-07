# Business Logic & Operational Rules — Skoracare PMS

Rules below are the **single source of truth** proposal: where the code already implements them they are marked ✅; where a decision is required, ⚠️ (decision id from `prd.md` §5).

## 1. Entity ownership (single source of truth)

| Entity | Source of truth | Notes |
|---|---|---|
| Business | `businesses` (owner = users.id, role admin) | slug unique; commission + GSTIN snapshotted downstream |
| Clinic | `doctor_clinics` (via `business_clinics`, clinic_id UNIQUE) | ⚠️ D2: `clinic_doctors` overlaps; consolidate |
| Doctor↔clinic practice | `doctor_clinics` rows | membership semantics to be unified in D2 |
| Staff assignment | `clinic_managers`, `receptionist_clinics` | per-clinic, not per-business |
| Patient | `users` (role patient) | platform-level, shared across clinics |
| Appointment | `appointments` | one row per visit; time stored normalized "h:mm AM/PM" |
| Consultation | `consultations` + 6 child tables | 1:0..1 with appointment |
| Prescription | consultation medications + PDF generation | PDF route authorized per scope |
| Bill | `billings` + `billing_line_items` | GST/method snapshots |
| Money movement | `ledger_transactions` | commission snapshot at write time |
| Subscription | `packages` + `package_payments` | Razorpay webhook fulfillment |
| SOS case | `sos_requests` → `sos_offers` → `sos_cases` | hub is runtime-only state |
| Audit | `audit_logs` | append-only |

## 2. Appointment state machine ✅

```
pending ──confirm──▶ confirmed ──complete──▶ completed
   │                     │                        
   └──────cancel─────────┴──────▶ cancelled       confirmed ──no-show──▶ no_show
```
- Creation: patient self-book (Find a Doctor only), or staff with `appointments-create`. **Invariant A:** doctors never create/edit/delete/cancel appointments (drizzle/0019+0030 revokes; enforced in `createPatientAppointment`/staff actions; re-verified Dec 2026).
- Time must parse, be in the future, fall in the doctor's schedule window (or default OPD), not duplicate (same patient+date+time anywhere; same doctor+date+time any patient).
- Slot cache invalidated on every booking/schedule write.
- Holiday advisory is non-blocking (emergency bookings allowed).
- Cancellation by patient: own, pre-completion only; staff: per permission.

## 3. Consultation & prescription rules ✅

- One consultation per appointment (unique); editable until bill finalized [R verify].
- Medication rows → e-prescription lines → PDF; **Add Prescription** affordance on the consultation page (Dec 2026).
- Consent forms: uploaded file + public signing portal (`my-consent/[slug]`) with TTL; certificate codes publicly verifiable.
- Follow-up reminders: created by owner-doctor or reception only (server-enforced Dec 2026); status workflow by any clinical staff.

## 4. Money rules

| Rule | Status |
|---|---|
| Bill total = Σ line items (+ GST if seller GSTIN) | ✅ |
| Payment methods: `cash`, `online` (Razorpay), `vendor` (pay-to-vendor: vendor collects full amount, bill marked paid, **no** income ledger row), `credit` (bill now, collect later via CollectCreditButton → converts to a real payment) | ✅ credit workflow verified during implementation (audit self-correction) |
| Every realized payment → `ledger_transactions` with owner share snapshot (`commission_percent` at payment time) | ✅ |
| Vendor entity is doctor-scoped (`vendors.doctor_id`) while money is business-scoped | ⚠️ inconsistency → D5 |
| Refund on cancel-after-online-pay | ⚠️ [R] trace required |
| `transactions` vs `ledger_transactions` | ✅ TWO-LEDGER INVARIANT: transactions = practice bookkeeping journal (per-collection payment events incl. partials, manual income, expenses w/ receipts + approval); ledger = platform split (one row per bill). Not duplicates — do not merge. |

## 5. Approval & rejection mechanisms ✅

| Flow | Approver | Outcome |
|---|---|---|
| Business registration | Super Admin | approve → owner user minted (temp password email, forced-change [R verify]) + business + clinic seeded; reject → record retained with reason |
| Expense approval | owner/manager with `income-expense-approve` | marks expense approved (legacy module — merges in D3) |
| Bill approval | `billing-approve` | gates printed/final bills [R verify exact behavior] |
| Prescription refill requests | doctor | approve/reject per request (mobile API) |
| SOS offer | doctor accept/decline | case opens on accept; expiry cron closes stale offers |
| Package purchase | automatic (webhook) | entitlement granted; manual super-admin payments view |

## 6. Registration/OTP rules ✅

- Signup requires email OTP; OTP single-use, expiring, invalidated **after** successful mail delivery (failed sends never strand the user); resend cooldown 60s; `EXPOSE_DEV_OTP` dev-only.
- SMTP must be configured (super-admin Email Setup) — fresh installs otherwise silently cannot mail [C] → onboarding banner (Phase 4).

## 7. SOS dispatch rules ✅

- Request from patient (or auto via mobile) → discovery radius/ranking → offers to on-call doctors → accept within expiry → case with OTP-verified arrival → completion + rating.
- Settings: availability toggles, pricing; events broadcast over SSE; expiry cron closes orphans.
- Constraint: one process (hub) until Redis.

## 8. Redundancies & conflicting functionalities

| Conflict | Resolution proposed |
|---|---|
| Income/expense vs billing ledger | D3 merge |
| `clinic_doctors` vs `doctor_clinics` | D2 consolidation |
| Two doctor panels' booking forms (doctor `/doctor/appointments/book` vs admin) share components — allowed, single logic | keep |
| Support + chat + notifications as three comms surfaces | keep distinct purposes; document boundaries |
| Vendor upload-test vs test-bookings reports | D5 fold into test-bookings |

## 9. Edge cases & exception handling (verified behaviors)

- Slot staleness between fetch and submit → server re-validates against schedule+booked; duplicate detector returns a user-facing message ✅
- DST/timezones: dates parsed as UTC calendar dates (audit R4) ✅
- Concurrent bookings: DB-level duplicate check + unique constraints where applicable [R: race window between check and insert for non-unique columns — verify Phase 3]
- Empty schedule → default OPD times, Sunday explicit message ✅
- Bill with zero lines / zero-amount payment [R verify]
- SOS with no available doctors → escalation path exists ✅
