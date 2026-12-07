# PRD — Skoracare PMS (reevaluated)

**Status:** proposed update — supersedes the feature deltas in `doc/planning/DASHBOARD_FEATURES.md` where they disagree. Written from the implemented system plus the owner's audit directives; nothing here is implemented yet without approval.

## 1. Product

**Skoracare** — multi-tenant clinic management SaaS for Indian clinics/solo practices: run the front desk, the clinical visit, the money, and emergencies; give patients a web+mobile self-service surface; sell access as subscription packages.

## 2. Users and their goals

| User | Goal | Panel |
|---|---|---|
| Super Admin (platform) | onboard businesses, mint owners, run masters/CMS/packages, watch audit + support | `/super-admin` |
| Business Owner (admin) | run their clinic(s): staff, schedule, money, oversight of clinical work | `/admin` |
| Clinic Manager | delegated operations on assigned clinics only | `/admin` |
| Doctor | see the day's queue, record visits, prescribe, bill, handle follow-ups & emergencies | `/doctor` |
| Receptionist | book, register patients, manage schedule/test/follow-up queues, front-desk billing | `/doctor` (rewritten space) |
| Patient | find a doctor, book, see records/prescriptions/bills, pay, emergency SOS | `/patient` + mobile |
| Vendor | (decide) receive lab/pharmacy work items, upload results | `/vendor` (token page only today) |

## 3. Functional requirements (by module)

### F1 Identity & onboarding
- Email+password auth with OTP verification on signup; password reset; session JWT with revocation (sessions table).
- Public **Register My Business** funnel: submit → super-admin review → approve mints owner account (temp password email) → reject records reason. *Acceptance: unauthenticated submit works; approval is the only account-minting path.*
- SMTP configured by super admin (Email Setup) before OTP-dependent flows work. *Acceptance: banner/check when unconfigured (new).*

### F2 Appointments
- Patient books **only via Find a Doctor** → single-doctor prefilled form; slot board shows every schedule slot; booked/past visibly disabled; selection persisted.
- Staff book for walk-ins (reception/owner/manager with `appointments-create`; doctors never create — invariant A).
- States: `pending → confirmed → completed` | `cancelled` | `no_show`; duplicate guard per patient+date+time; reschedule/cancel by owner of the booking.
- Slots derive from doctor schedules (or default OPD when none); 30-min granularity; holiday advisory non-blocking.

### F3 Clinical record
- Consultation per appointment: symptoms, examination, diagnosis, lab tests, medications (structured lines), notes, vitals; e-prescription PDF; optional consent form with public signing portal; AI scribe (mobile).
- **Add Prescription** is the visible primary action of the consultation page.

### F4 Money
- Bills with line items, GST (snapshot seller GSTIN), payment methods: counter, online (Razorpay), pay-to-vendor, credit (workflow TBD — decision D4).
- Every payment writes `ledger_transactions` with the owner commission snapshot; Excel export; doctor sees own billing.
- Legacy income/expense to be consolidated (decision D3).

### F5 Diagnostics
- Doctor's test catalog; test bookings with report upload; patient lab-test booking API exists (web UI thin — decision D6).

### F6 Follow-ups & reminders
- Owner/reception create follow-up reminders; doctors work status; patient sees them.

### F7 Emergency (SOS)
- Patient triggers SOS → dispatch offers nearby on-call doctors (ranking, ETA) → accept/decline → case lifecycle with OTP verify, location, completion, rating; expiry cron; pricing settings.

### F8 Subscriptions & platform commerce
- Razorpay packages per business; webhook fulfillment; entitlement checks gate features; super-admin payments view.

### F9 Communication & notifications
- Chat rooms (doctor↔patient, owner↔staff); web-push + device tokens; in-app notification centers per panel.

### F10 Content & public web
- Landing CMS, blogs, pricing, policies, contact/leads; public certificate verification; public bill pay.

### F11 Governance
- Audit log of security-relevant actions; super-admin audit viewer; support ticket system across all roles; masters management (symptoms/exams/diagnoses/medicines/tests).

## 4. Non-functional requirements

| NFR | Requirement | Current |
|---|---|---|
| Security | OWASP Top-10 controls; PHI at rest encrypted; CSP nonce-locked; rate limiting; audit trail | ✅ strong |
| Verification | Automated suite green in CI; guard scripts pass | ❌ rebuilt in Phase 1 |
| Deployment | Single aaPanel box, one Node process, PM2; nginx SSE config documented | ✅ documented, guard missing |
| Scale path | Redis-backed limiter+hub when >1 instance needed | code exists, untested |
| Privacy | PHI access audited; retention policy defined | ❌ Phase 3 |
| Performance | p95 dashboard < 1s on 2 vCPU; EXPLAIN-verified hot queries | unverified [R] |
| Mobile parity | Mobile API mirrors web rules via shared lib | ✅ by construction |

## 5. Decisions required from the owner before implementation

| # | Decision | Options | Recommendation |
|---|---|---|---|
| D1 | Test-suite rebuild scope | (a) security/scope only, (b) + core flows, (c) full former 150 | (b) |
| D2 | Clinic-entity model | keep dual tables / consolidate on `doctor_clinics` / introduce true `clinics` table | consolidate after data audit |
| D3 | Income/expense legacy | merge expenses into ledger / keep parallel | merge |
| D4 | `credit` payment method | implement workflow / remove from enum | remove unless a payer exists |
| D5 | Vendor module | build proper vendor surface / strip to internal vendors list | strip (vendors as payees only) |
| D6 | Patient lab-test web booking | build UI / keep mobile-only | defer |
| D7 | Shop/inventory | invest / hide from nav | hide pending product need |
| D8 | Accountant & Nurse roles | seed them out / build surfaces | seed out |
