# End-to-End Workflows — Skoracare PMS

Format per workflow: **Initiating actor → prerequisites → steps & decision points → state transitions → exceptions → outcome.** ✅ = verified in code/dev runs during the Dec 2026 sessions; [R] = reasoned, verify in Phase 7.

## W1 — Platform onboarding of a clinic ✅
Public visitor → `/register-business` (validated form, audit-logged) → **Super Admin** reviews queue → Approve: mints owner account (temp-password email) + business + clinic; Reject: record kept with reason. Exceptions: duplicate email/slug rejected at validation; SMTP unconfigured blocks the temp-password mail [C known]. Outcome: owner can log in, forced to configure clinic.

## W2 — Patient onboarding ✅
Signup → email OTP (60s resend cooldown; invalidated only after successful send) → account (role patient). Forgot-password via token email. Exceptions: OTP expired/used → re-request; SMTP down → clear "not configured" surface, no lockout.

## W3 — Patient books an appointment ✅ (Dec 2026)
Patient → Find a Doctor → "Book appointment" on one doctor → single-doctor prefilled form (no other doctors listed) → visit type → date → slot board (booked/past disabled, selectable chips) → submit. Server: guard → validate doctor/date/time → schedule window + future + duplicate checks → create (walk-in patient registration bundled for staff bookings) → invalidate slot cache → confirmation email. Dead-ends eliminated: `/patient/appointments/book` without `?doctor=` redirects to Find a Doctor; Appointments tab has no booking entry. Exceptions: duplicate → explicit message; stale slots → server re-validation; holiday → advisory only.

## W4 — The clinical visit ✅
Staff/doctor opens queue → consultation page (Add Prescription is the primary action) → records symptoms/exam/diagnosis/labs/medications/vitals → save (consultation row + children) → e-prescription PDF available → optional consent file → public signing portal → follow-up reminder (owner/reception) → follow-up work list. Exceptions: consultation 404s fixed (practice-scope joins); recorded banner prevents double-entry confusion.

## W5 — Billing & money ✅ (part [R])
Reception/owner/doctor(with grant) creates bill → line items + GST snapshot → payment: counter (cash) → income ledger row + owner split; online → Razorpay checkout → webhook verify → paid; pay-to-vendor → vendor collects, bill paid, no income row. Export to Excel. Outcome: `ledger_transactions` history immutable-ish (append), commission snapshot preserved. [R] cancel-after-online-pay refund path; `credit` method workflow undefined (D4).

## W6 — Staff & permission management ✅
Owner → Staff page → create receptionist/manager/doctor → role + clinic assignment + permission grants (module parents + action children; 0040) → sessions issued. Edits: permission dialog per user; role templates from seed. Restrictions: grant-within-holdings [R verify all paths]. Outcome: adaptive nav + server enforcement.

## W7 — Follow-up lifecycle ✅
Owner-doctor or reception creates reminder (member doctors blocked server-side) → list work → status updates (scheduled/contacted/completed…) → patient sees follow-up. No dead end: every reminder has an owner and a status path.

## W8 — Emergency (SOS) dispatch ✅ engine / [R] scale
Patient triggers SOS (web/mobile) → request row → hub broadcasts → discovery ranks nearby available doctors → offers → accept/decline (expiry) → case: location stream, call, OTP-verified arrival, EMR link, complete → rating + history. Exceptions: no responders → escalation; stale offers → cron expiry. Outcome: closed case with audit trail. Constraint: single process until Redis.

## W9 — Subscription purchase ✅ / [R] reliability
Super Admin defines packages → owner buys (Razorpay order) → webhook (raw-body HMAC) → fulfillment → entitlements gate features. Exceptions: webhook retry/idempotency by order id; manual super-admin payments view for reconciliation. [R] no replay tooling.

## W10 — Diagnostics ✅ / [R] web parity
Doctor defines test catalog → reception/doctor books test (test-bookings) → report upload (token-gated vendor upload possible) → patient sees report (web + mobile; biomarkers on mobile). Patient lab self-book: mobile-only today (D6).

## W11 — Support ✅
Any role creates ticket (min 3-char message; doctor/receptionist/admin/manager; success confirmation cards) → super-admin queue (exportable) → replies → resolution. Mobile mirror exists.

## W12 — Notifications ⚠ breadth
In-app notification centers per panel + web-push + device tokens; triggers wired for key events (appointments, SOS, chat) [R: full trigger inventory unverified] → Phase 4 audit.

## W13 — Content & marketing ✅
Super Admin edits landing sections/blogs/categories → public site renders; contact form → leads; pricing page actions (plan interest). Certificate verify + bill pay are public, rate-limited.

## W14 — Account lifecycle ⚠
Login/2FA-lite (OTP at signup only) → sessions revocable; profile edits; password reset; deactivation paths exist per role [R: verify every deactivation revokes sessions + pushes logout to mobile]. No self-service account deletion for patients [R: privacy gap → Phase 3].

## Anti-workflow checks (dead ends, conflicts)

| Check | Result |
|---|---|
| Booking reachable only via Find a Doctor | ✅ |
| No orphan statuses (e.g. confirmed-without-consultation forever) | ✅ cancel/no-show paths |
| Registration funnel without approval = no account | ✅ |
| Failed email never destroys user input | ✅ OTP invalidation-after-delivery |
| Cancelled doctor still resolvable in history | ✅ left-join fixes Dec 2026 |
