# SkoraCare — Independent Code Audit

**Date:** 2026-11-05 · **Stack:** Next.js 16.3.0 (App Router) · React 19.2.8 · TypeScript 5 · Drizzle ORM 0.45.3 + MySQL2 · Zod 4.6.5 · jose 6.2.12 · bcryptjs 3 · Tailwind 4 · Expo (React Native, separate repo)

**Primary purpose:** Multi-tenant clinic/PMS — appointments, billing, prescriptions, lab test bookings, staff/roles, plus an Uber-style emergency (SOS) dispatch system with a native mobile client. Handles PHI, Aadhaar national IDs, and payments.

**Core focus:** General health check, weighted to **security and performance**.

**Scale:** ~64.6k LOC · 122 API route files · 40 action files · 25 migrations · 25 test files · 7 roles (patient, doctor, receptionist, admin/owner, manager, vendor, super_admin)

---

## Preface — this is a re-audit, and that changes what it's for

`AUDIT_REPORT.md` already held an audit claiming **19 of 19 remediation items closed** except Redis (open by design). This report exists because a report that reads as "fully remediated" is itself a risk: work ordered from it skips what it never looked at.

I therefore re-verified the prior report's claims independently before adding anything. **Most hold.** Confirmed by my own reading and execution:

| Prior claim | My verification |
|---|---|
| Test suite restored, 150 green | `npm test` → **150 pass / 0 fail** |
| Typecheck clean (was 5 fictitious errors) | `tsc --noEmit` → **0 errors** |
| `.env` never committed; `.gitignore` tightened to `.env.*` | `git ls-files` → only `.env.example`; no `.env` object in **any** commit (`git rev-list --all --objects`) |
| Path traversal — `resolveWithinStorage` uses `path.relative`, enforced by `scripts/check-storage-guard.mjs` | Correct, no bypass found |
| Upload type confusion — magic-byte sniff, extension from bytes | Correct on all three upload helpers |
| Zero `dangerouslySetInnerHTML` / zero raw SQL / zero `eval` | Verified: 0 / 0 / 0 |
| Session hardening — AUTH_SECRET fail-closed, revocation, idle timeout | Correct (`lib/auth/session.ts:43-58`) |
| Razorpay webhook HMAC over raw body | Correct (`webhook/route.ts:16` before parse) |
| Rate limiting on auth actions | Correct, per-email + per-IP |
| SSE stream cap + swallowed-error counter | Verified present (`hub.ts:62`, `:110`) |
| `getAvailableSlots` cached + timezone parse fixed | Verified (30s TTL, `weekdayOf` UTC) |

**What the prior audit's own notes admit it never did — and where the real findings were:** `npm audit` (never run), coverage *ratios* rather than spot reads (trial gating), and auth on exported *server actions* rather than only route handlers.

---

## Executive summary

The two problems that actually matter are **one unpatched critical CVE and one unauthenticated PHI endpoint**, and both sit in the blind spot of a report that read as complete.

1. **`next@16.3.0` carries 13 critical advisories including unauthenticated RCE** (CVSS 9.0). `npm audit` was never run in the prior audit. Fix is `next@16.4.5` — a non-major bump.
2. **`app/admin/consultations/[appointmentId]/actions.ts` is an exported server action with zero authorization**, and it accepts `doctorIds` — the tenant scope — as a **caller-supplied parameter**. Any unauthenticated caller who names a doctor id reads that patient's full clinical record.

Beyond those, the picture is a codebase with genuinely good bones that has drifted at its seams: the newest surfaces (SOS dispatch, mobile API, packages) were hardened carefully, then *reimplemented* in adjacent places without carrying the controls across. Five findings below are that exact failure mode.

| Dimension | Verdict |
|---|---|
| Architecture | Clean layering, real guards, excellent comments. Drift where a surface was copied. |
| Security | **2 Critical-class, 3 High.** Strong primitives (crypto, paths, sessions); gaps are in coverage, not implementation. |
| Performance | Several real high-impact issues: an unbounded N+1 on the support page, and a geo discovery query without a bounding-box prefilter. |
| Robustness | Test suite green and meaningful; edge handling is unusually careful. |
| Tech debt | Low. 2 TODO/FIXME in 64k LOC; naming and comments are a genuine strength. |

Everything below was verified by reading the file. Where I did not personally confirm a sub-agent's claim, it is marked as such.

---

## 1. Architecture & Patterns

### Structural integrity

Layering holds. The dependency direction is real, not aspirational:

```
app/api/**        → thin HTTP adapters (parse → guard → delegate → envelope)
app/**/actions.ts → "use server", guards from lib/auth, data via lib/queries
lib/queries/**    → all data access (no HTTP, no `cookies()`)
lib/auth/**       → guards + session + permissions (no business rules)
lib/dispatch/**   → emergency domain logic
components/       → presentation
```

I specifically checked the two claims most likely to be fiction. First, the **mobile namespace is genuinely additive**: `app/api/mobile/_helpers.ts` delegates every guard to `lib/auth/*`, and its `requireDoctorModule` docstring explains *why* admin roles are excluded — feeding a user id to `resolvePracticeDoctorId` "would silently return another practice's rows" (`_helpers.ts:145-149`). That comment prevents a real regression class. Second, the **SOS accept race** is a database-level compare-and-swap, not an optimistic check (`lib/dispatch/actions.ts:225-231`).

**SOLID — SRP is the weak point.** `lib/db/schema.ts` at 1,901 lines covers 72 tables; conventional for Drizzle and splitting would complicate migrations more than it helps. The four largest files (`lib/queries/doctor.ts` 1,177; `app/doctor/appointments/actions.ts` 949; `lib/queries/admin.ts` 856; `lib/dispatch/actions.ts` 771) are aggregators that delegate, not god-objects.

### Anti-patterns

**A1. `AUTH_SECRET` dev fallback for encryption is unreachable in production — but the salt is static.** `lib/security/crypto.ts:43`. Correct: HKDF with distinct purpose labels, and it **throws** rather than using a weak key when `AUTH_SECRET` is unset in production. The residue is that the HKDF salt (`"skoracare-secret-v1"`, line 43) is hardcoded, so rotating the deployment doesn't change it. Low impact given AES-GCM with a random 12-byte IV per value, but the `skc1:` prefix is the only migration signal.

**A2. Two chat "room resolvers" — but they are identical, which is the correct kind of duplication.** `app/doctor/chat/actions.ts:13-29` and `app/api/mobile/doctor/chat/route.ts:146-162` both resolve the room named `"Doctors Group"` with the same duplicate-key race handling. Acceptable; note the underlying room is global (see V11).

**A3. `lib/mail/send.ts` `html` parameter is dead surface.** `assertHeaderSafe` correctly guards recipient/subject/fromName against CRLF injection (`:52-57, :106-110`) — real protection. But no caller passes `html:` (verified: 0 callers), so an email-XSS vector exists with nothing behind it today.

**A4. `.env.example` documents 7 keys; the live `.env` uses 10.** Missing: `EXPOSE_DEV_OTP`, `SEED_ADMIN_EMAIL`, `SEED_PASSWORD`. The example is the copy target for every new deploy, so an operator following it silently omits two security-relevant settings.

**A5. `lib/packages/razorpay.ts:49-53` spreads caller headers over the credential.** `...(init.headers ?? {})` lands *after* `Authorization`, so a caller-supplied `authorization` header would clobber the Razorpay credential. No current caller passes headers; latent, one-line fix.

### Data flow assessment

Sound, with one breach. "Guard resolves identity server-side, scope is derived, never trusted from input" holds throughout, including in the newest untracked code: `app/api/mobile/doctor/sos/feed/route.ts:34` takes the doctor id from the session; `app/api/mobile/patient/sos/status/[id]/route.ts` returns an indistinguishable 404 for another patient's id; `lib/auth/action-scope.ts:118-130` refuses a doctor-role caller retargeting a booking. The one breach is V1, where a *page* derives scope correctly and its *action* accepts it from input.

---

## 2. Security Vulnerabilities

### What is already strong — verify before changing anything

- **Path traversal** — `lib/utils/uploads.ts:22` `path.relative` containment, and `scripts/check-storage-guard.mjs` fails the build if a route reintroduces `startsWith`.
- **Upload type confusion** — magic-byte sniffers in `lib/uploads/media.ts`, `lib/files/consent-upload.ts`, and the vendor action; the stored extension is always derived from bytes.
- **XSS** — zero `dangerouslySetInnerHTML`. The one SVG-serving route attaches `default-src 'none'`; the public CMS route deliberately excludes SVG.
- **SQL injection** — zero raw interpolation. Drizzle parameterizes `LIKE` searches (`lib/queries/admin.ts:240`, `app/api/doctor/patients/export/route.ts:25`).
- **Sessions** — `lib/auth/session.ts` hard-fails on absent/short/placeholder `AUTH_SECRET`, enforces server-side revocation, idle timeout, and throttled `last_activity` that fails *open* so a DB hiccup never logs out a live user.
- **Password reset** — TTL, single-use, constant-time token compare, full session revocation.
- **Bearer tokens** — SHA-256, `timingSafeEqual`, and `deactivated` (403) correctly split from `unauthenticated` (401).
- **Crypto at rest** — AES-256-GCM, random IV per value, throws in production rather than using a weak key.
- **SOS accept race** — DB-level compare-and-swap; no second path ever sets `acceptedBy`.
- **Mail** — STARTTLS upgraded *before* AUTH; CRLF-injection guard on every header field.
- **Push endpoints** — `lib/push/endpoint.ts` rejects non-http(s), URL-embedded credentials, and non-allowlisted hosts.

### V1 — Unauthenticated PHI disclosure via exported server action — **CRITICAL**
`app/admin/consultations/[appointmentId]/actions.ts:30-54`

`getConsultationRecordForAdmin(appointmentId, doctorIds)` lives in a `"use server"` module, so it has a server-action id and is a callable HTTP endpoint. It contains **zero** authorization — verified by grep, 0 matches for `requireAdminTier` / `requireWriteScope` / `requireRole` / `getCurrentUser` / `hasPermission`. Its `doctorIds` parameter is the tenant scope, and it is used directly in the ownership filter:

```ts
.where(and(eq(appointments.id, appointmentId), inArray(appointments.doctorId, doctorIds)));
```

**Why it is exploitable.** The page that calls it derives scope correctly (`page.tsx:26,32`: `requireAdminTier` then `getBusinessScope()`), but that guard does not run on a direct action call. An attacker POSTs `{ appointmentId: <any id>, doctorIds: [<that doctor's id>] }` and the filter is satisfied by their own value, returning patient name, phone, symptoms, examination, diagnosis, lab notes, medications, medical history and follow-up. The appointment id space is small and sequential, so this enumerates the whole database with no session at all. Only one caller exists and it is correct (`page.tsx:46`); the client component imports the file as `import type` only, so there is no client-runtime exposure.

Introduced by commit **`aac9456`** ("fix: close role authorization and scoping defects") — the fix that created the hole.

**Fix.** Derive scope server-side and delete it from the signature:
```ts
export async function getConsultationRecordForAdmin(appointmentId: number) {
  await requireAdminTier("/admin/consultations");
  const { doctorIds } = await getBusinessScope();
  ...
}
```
then update the single caller. A sweep for other actions accepting scope as a parameter is warranted (see D1).

### V2 — Unpatched critical CVEs in the framework — **CRITICAL**
`package.json` / `package-lock.json` — `next@16.3.0`, `zod@4.6.5`

The prior audit's notes state no `npm audit` was run. It was needed:

| Package | Severity | Advisory | Fixed in |
|---|---|---|---|
| `next` | critical | Unauthenticated RCE on windows-hosted servers (GHSA-p293-qw3h-jr36, CVSS 9.0) | 16.3.3 |
| `next` | critical | Unauthenticated RCE in Image Optimization / AVIF (GHSA-2xp9-vwfh-vxw4) | 16.3.3 |
| `next` | critical | RCE in `next/og` ImageResponse (GHSA-vcvr-r3jv-pc5j) | 16.3.6 |
| `next` | critical | Unauthenticated RCE via SVG in Image Optimization (GHSA-2464-fhr4-w9xw) | 16.4.1 |
| `next` | critical | RCE in `use cache` functions returning typed arrays (GHSA-673q-mjm6-r5xr) | 16.4.1 |
| `next` | high | DoS in App Router via Server Actions (GHSA-p3m5-59mp-jv5r) | 16.4.1 |
| `next` | moderate | SSRF in Image Optimization; SSG/ISR cache poisoning enabling cross-user content substitution; Draft Mode content leak across `use cache` | 16.3.8+ |
| `zod` | high | Memory exhaustion on oversized constrained collections (GHSA-mrhx-c7xc-m3w5) | 4.6.6 |
| `sharp` | high | librsvg vulnerability (GHSA-wq5f-xc86-pv6w) | transitive |
| `source-map-js` | high | Event-loop DoS via indexed source-map offsets | transitive |

Production-dependency audit totals: **1 critical, 3 high**.

This is directly relevant rather than generic hygiene: the app is Windows-hosted (the deployment target), it runs Server Actions behind a 200 MB body limit, and it uses App Router. The cache-poisoning advisories matter less here *because* `app/layout.tsx` sets `export const dynamic = "force-dynamic"` (line 71), a deliberate choice that incidentally removes the SSG/ISR exposure.

**Fix.** `npm i next@16.4.5 zod@latest` (non-major bump), re-run the suite, and add `npm audit --omit=dev --audit-level=high` to the pre-deploy checklist.

### V3 — Owner/admin tier is never trial- or plan-gated — **HIGH**
`lib/auth/action-scope.ts:88-101`, `lib/auth/guard.ts:123-134`, `app/admin/layout.tsx`, and 0 of 18 `app/api/mobile/admin/**` routes

Every doctor and receptionist write path re-asserts `isTrialExpired` (`action-scope.ts:74`, `server-permissions.ts:56`, `guard.ts:56,76`), deliberately, because the layout check only guards page renders. The admin branch of `requireWriteScope` does not:

```ts
if (user.role === "admin" || user.role === "manager") {
  if (user.role === "manager" && !(await hasPermission(user.id, permission))) return null;
  const scope = await getBusinessScope();
  if (scope.doctorIds.length === 0) return null;   // expiry never checked
```

`requireAdminPermission` returns early for `admin` with no check (`guard.ts:129`), `app/admin/layout.tsx` applies no gate, and a grep of the 18 mobile-admin routes finds `isTrialExpired` in **0**.

**Why it is exploitable.** No attacker is required; this is the normal state of every expired trial. The moment a doctor's `trialEndsAt` passes, the doctor and receptionist logins lock out completely while the business owner retains full appointment/billing/patient/vendor CRUD. It contradicts the promise the product makes to the owner (`components/packages/plan-card.tsx:223`: "doctor and receptionist logins stay locked until a new plan is purchased"), and it is a revenue-integrity defect as much as an authorization one.

The subtlety for the fix: `lib/packages/fulfillment.ts:84` credits `payment.userId` (the buyer doctor), and `isTrialExpired` reads `role: "doctor"` only, so the gate must resolve the **anchor doctor's** expiry rather than the caller's own field, which for an owner may differ from `scope.doctorIds[0]`. `/api/packages/order` and `/verify` must keep their exemption so renewal still works.

**Fix.** Add an expiry check to the admin branch keyed on the anchor doctor, mirroring the doctor branch.

### V4 — SOS geo discovery is unindexable and unfiltered — **HIGH**
`lib/dispatch/geo.ts:62-103`; `lib/db/schema.ts:65-66, 524-525`

`findNearbyOnDutyDoctors` runs on **every SOS trigger**, the emergency path where query time is response time. Three compounding problems:

1. **The coordinate columns in the tables it scans are still `varchar(255)`.** `users.latitude/longitude` and `doctor_clinics.latitude/longitude` were never converted. Migration `0025_sos_coordinates_numeric.sql` converted `sos_requests` and `sos_cases` (lines 25-33), the tables that *store* locations, not the tables the *discovery* query *scans*. The prior audit recorded "coordinates migrated to DECIMAL — done" and fixed the wrong tables for the hot path.
2. **No bounding-box prefilter.** It loads every on-duty doctor and every one of their active clinics, then computes haversine in JS over all of them. As strings, `Number(clinic.latitude)` cannot use any index.
3. **`onDutyDoctors.find(...)` inside the clinic loop** (line 102) gives O(doctors × clinics × doctors).

**Fix, in order.** Replace the `.find()` with a `Map` built once; convert both tables to `DECIMAL(10,7)`; push the coarse cut into SQL with `between(lat, minLat, maxLat) and between(lng, minLng, maxLng)` derived from `radiusKm`, refining survivors with haversine in JS. A B-tree composite `(latitude, longitude)` is the right choice here; MySQL B-tree serves a small radius box well, whereas `SPATIAL` cannot serve a general radius query without `ST_Contains` and does not help the `role`/`status`/`on_duty` equality filters.

### V5 — Vendor lab-report upload is unauthenticated with no rate limit — **HIGH**
`app/vendor/upload-test/[token]/actions.ts:47-149`

The prior audit's verification notes claim every unguarded route was confirmed either public-by-design or a documented exception, based on a scan of 122 **route** files. This is a **server action**, so that scan never saw it. It is genuinely public by design (legacy parity: the token is the bearer credential) and the token is strong — `crypto.randomBytes(24).toString("hex")` at `app/doctor/test-bookings/actions.ts:57`, 192 bits.

The real gap: **`authRateLimit` appears 0 times in the file.** Every other public token path is throttled (consent at 10/hr, OTP, login, signup, contact, demo). This one writes a file to disk and mutates a booking row unthrottled.

Also here: the token is uniquely indexed so the DB match is authoritative, but line 65's re-check `booking.uploadLinkToken !== token` is redundant; a constant-time compare would match `reset-password/actions.ts:29`, though practical risk is negligible.

The surrounding business rules are otherwise well done: TTL anchored on `updatedAt` with fail-closed on a missing timestamp (`token-ttl.ts:16-20`), cancelled bookings refused, and a conditional `WHERE id=? AND uploadedFilePath IS NULL AND status IN ('pending','in-progress')` whose `affectedRows !== 1` makes concurrent uploads fail cleanly rather than clobber.

**Fix.** Add a per-token limiter (about 10/hr) before the DB lookup, and fall back to a per-IP key for unknown tokens so the enumeration attempt itself is bounded.

### V6 — Razorpay Checkout cannot load under the production CSP — **HIGH**
`proxy.ts:61,73,75` vs `components/packages/package-checkout-button.tsx:43-58`

Production `script-src` is `'self' 'nonce-…' 'strict-dynamic'`, which is correct, and the nonce mechanism is genuinely right (8 directives set sanely, HSTS, `object-src 'none'`, `base-uri`/`form-action 'self'`, CSP on both request and response headers). But checkout needs cross-origin allowances that are absent:

- `script-src` — the injected `checkout.razorpay.com/v1/checkout.js` **will** execute, because `strict-dynamic` propagates trust from the nonced bootstrap to scripts React inserts. This part is fine.
- `frame-src 'self'` (line 75) — **blocks** Razorpay's cross-origin checkout iframe.
- `connect-src 'self'` (line 73) — **blocks** the XHRs Razorpay makes to its own APIs.

So package purchase is broken in production. The same CSP applies in development, so this likely fails everywhere and has gone unnoticed; I found no Razorpay origin anywhere in the CSP.

**Fix.** Add `https://checkout.razorpay.com https://api.razorpay.com` to `script-src`, `connect-src`, `frame-src`, and to `form-action` if the redirect flow is used.

### V7 — Cross-tenant group chat — **MEDIUM**
`app/doctor/chat/actions.ts:13-29, 77-117`; `lib/queries/doctor.ts:797`; `app/api/mobile/doctor/chat/route.ts`

A single room named `"Doctors Group"` is shared by **every doctor and receptionist on the deployment**. Any caller with `chat-view` reads all of it, via the web poll (`actions.ts:96`) and `getChatData`. This is the only read in the codebase not scoped to `doctorIds`; the rest of the tenancy model is disciplined.

Per-message delete/edit are correctly scoped by `senderId = user.id` (`:157`, `:251`) and polling is rate-limited, so this is a confidentiality defect rather than an integrity one. For a B2B clinic product, operational detail posted by one tenant's staff is visible to every other tenant.

**Fix.** Scope the room to a practice (`doctorId`/`clinicId` on `chatRooms` plus membership), or if the global room is a deliberate product decision, gate it to the `doctor` role and surface an explicit cross-tenant disclosure notice.

### V8 — Receptionist write scope is wider than read scope — **MEDIUM**
`lib/auth/action-scope.ts:78`

Receptionists get `requireWriteScope`'s `doctorIds` from `getPracticeDoctorIds(anchor)`, the **entire practice**, while reads use `listDoctorIdsFor` then `getReceptionistClinicIds` then `getDoctorIdsAtClinics`, i.e. **assigned clinics only**. `app/doctor/appointments/actions.ts:159` even documents the intent ("a per-clinic front desk can't book at a clinic outside their assignment"), but the write scope it is checked against is practice-wide, so the restriction is defeated. `ensurePatientInScope` (`action-scope.ts:123`) likewise matches `referenceRoleId` across the whole practice.

**Fix.** Return the same per-clinic scope from `requireWriteScope` that reads use, keeping `anchorDoctorId` as the practice owner.

### V9 — CSRF guard reach on state-changing cookie routes is inconsistent — **MEDIUM**
`lib/security/csrf.ts`; 8 route handlers

The Origin check is wired into only the `/api/mobile/emergency/**` set plus `/api/packages/order`. Eight other cookie-authenticated routes export state-changing handlers with no Origin check:

| Route | Effect |
|---|---|
| `app/api/mobile/session/route.ts` | `DELETE` destroys the session (forced logout); `POST` is a JSON login (session-fixation flavoured) |
| `app/api/mobile/doctor/chat/route.ts` | `POST` writes into a clinical chat thread; `PUT` mutates settings |
| `app/api/mobile/device-tokens/route.ts` | `POST`/`DELETE` register/unregister a **push token**, which can redirect the SOS emergency stream |
| `app/api/mobile/emergency/availability/route.ts` | `PUT` toggles on-duty state |
| `app/api/patient/test-reports/[id]/summarize/route.ts` | `POST` triggers a summarization over a lab report |
| `app/api/integrations/email-check/route.ts` | `POST` proxies a name lookup to a third party |
| `app/api/doctor/income-expense/export/route.ts` | `POST` with caller-chosen ids exports financial records; response handed to the caller |
| `app/api/packages/verify/route.ts` | Grants access; missing the guard its sibling `order` route has |

The cookie is `sameSite: "lax"`, which blocks cross-**site** POSTs but not same-site requests — exactly the case the guard's own docstring says it exists to cover (`csrf.ts:18-26`). For routes that read `request.json()`, a cross-origin JSON request requires a preflight an attacker cannot pass, so the practical risk is concentrated on `DELETE /api/mobile/session`, the chat write, and the export.

There is a second, structural issue: the `/api/mobile/**` namespace was designed for a native bearer client but authenticates most of its routes with the browser session cookie, so "browser-reachable and CSRF-able" versus "native-only and not CSRF-able" is per-route convention rather than an enforced or documented rule. That ambiguity is how the gap arose.

**Fix.** Call `csrfGuard(request)` at the top of every cookie-session state-changing handler, or move it into `requireApiRole`/`requireApiPermission`/`requireApiDoctorOnly` in `lib/auth/guard.ts` so it cannot be forgotten. `rejectForeignOrigin` returns `{ok:true}` when `Origin` is absent, so the native app and curl are unaffected. Document the mobile auth rule explicitly.

### V10 — Webhook fulfillment is not transactional — **MEDIUM**
`lib/packages/fulfillment.ts:92-117`

The atomic claim itself is correct: `UPDATE package_payments SET status='paid' … WHERE razorpay_order_id=? AND status='created'` with an `affectedRows === 0` re-read. But that claim (line 92), the read before it (line 46), and the `users.trial_ends_at` update (line 114) are three separate statements with **no surrounding transaction**.

If the process dies between the claim and the user update, `package_payments` says `paid` but access was never extended. The webhook returned 500, Razorpay retries, and every retry hits the `alreadyFulfilled` early return at line 64, so the access is never repaired. Silent, permanent, and unrecoverable without manual super-admin intervention.

The payment core is otherwise well built and I verified it directly: order amounts come from the server-side catalog and never from the body (`order/route.ts:59`), the signature is checked before any entitlement work and in constant time, `payment.status === "captured"` is asserted (the most commonly abused gap in Razorpay integrations), the webhook HMACs over the raw request text, and no secret has a `NEXT_PUBLIC_` variant.

**Fix.** Wrap lines 46-117 in `db.transaction`, and on the `alreadyFulfilled` path verify `trial_ends_at` was actually written, repairing it if not. The webhook should also return 200 on business rejections that retrying cannot fix, rather than 5xx forever.

### V11 — Accepted SOS doctor never learns the patient identity — **MEDIUM (functional)**
`app/api/doctor/sos/status/route.ts:75` and `app/api/mobile/doctor/sos/feed/route.ts:87`

Masking patient identity until acceptance is the right design and `maskPatient` (`lib/dispatch/geo.ts:24-27`) implements it correctly. But the `active` bucket — rows where this doctor has **already accepted** — is masked too, so the accepting doctor cannot see who they are treating; they must make a second call to `/api/mobile/emergency/requests/{id}/case`, which does reveal name and phone (`case/route.ts:91`). Both surfaces behave identically, so this is one bug in two places rather than mirror drift.

**Fix.** Pass the real name through for the `active` bucket, keeping the offer bucket masked.

### V12 — Missing throttle on routes that call the guards directly — **MEDIUM**
`app/api/doctor/sos/status/route.ts`, `app/api/patient/available-slots/route.ts`, and other direct-guard callers

The per-user budget (300/min) was added to the mobile actor helpers via `withThrottle`, and the test confirms it is generous against a 2s tracker poll. But routes using `requireApiRole`/`requireApiPermission`/`requireApiDoctorOnly` **directly** bypass `withThrottle`, including `/api/doctor/sos/status`, documented as ordinary polling for every open doctor panel.

**Fix.** Put the throttle inside the guard in `lib/auth/guard.ts` rather than wrapping selected call sites, so coverage is automatic.

### V13 — Unauthenticated user enumeration via response timing — **LOW**
`app/(auth)/login/actions.ts:70-79`; `app/api/mobile/session/route.ts:95-104`

Both return the same message for unknown-account and bad-password, which is correct. But `users.password` is `notNull()` (`lib/db/schema.ts:52`), so the unknown-account branch returns **before** any bcrypt comparison while the bad-password branch pays a full `bcrypt.compare` (~100 ms at cost 10). The measurable timing difference enumerates valid accounts. This is the classic failure of a UI-level fix that the code path contradicts. Per-account rate limiting (5 logins/15 min, reset on success) keeps this Low.

**Fix.** Hash and discard on the unknown-account path:
```ts
if (!user) { await hashPassword(password); await audit.loginFailed({ email, reason: "no_account" }); return … }
```

### V14 — Push payload carries patient identity to third-party providers — **LOW (compliance)**
`lib/dispatch/hub.ts:166-187` to `lib/push/client.ts` / `lib/push/native.ts` (Expo to FCM/APNs)

`sosAnnouncementPushPayload` sets `body: "${info.patient} needs urgent help (${info.complaint})"`. The name is the masked form, which is privacy-correct, but the presenting complaint is clinical detail transiting Expo to FCM/APNs and landing on lock screens. For a PHI-handling product this needs a BAA with each provider, or a payload that never leaves the origin.

**Fix.** Send an opaque reference and load details post-auth, or document Expo/Google/Apple as covered sub-processors with BAAs in place.

### V15 — PHI egress guard has residual holes — **LOW**
`lib/integrations/public-apis/client.ts:75-81`

`containsLikelyPhi` blocks runs of 6 or more digits, phone-shaped strings, and emails. Sensible and enforced. Residual gaps: a 5-digit sequence passes, and the guard only protects callers that invoke it, so it is worth auditing that the India provider and reference-search paths call it before sending.

### V16 — gitignore gap: `audit.html` is stageable — **MEDIUM (hygiene)**
`.gitignore`

`audit.html` (65.5 KB) is untracked and **not** ignored, so `git add .` stages it. I confirmed it contains no credentials or PHI; its `AUTH_SECRET` mentions are prose describing the *fixed* key-derivation flaw. So this is hygiene rather than a leak — but it is exactly the pattern that becomes an incident the next time the report is regenerated with a code or config excerpt in it.

**Fix.** Add `audit.html` and an `AUDIT*` glob.

### Dependency posture — *Informational*

All lockfile entries carry `integrity`, no `http://` registry URLs, no obvious tampering signal. `package-lock.json` is tracked, which is correct. `lucide-react` declares `^1.31.0` and resolves `1.48.0`, so the caret has ranged widely; tighten it to the resolved version. `next` is exactly pinned, which is good practice worth keeping.

---

## 3. Performance & Scalability

### P1 — Unbounded N+1 on the super-admin support page — **HIGH**
`lib/queries/support.ts:7-40`

```ts
const tickets = await db.select({...}).from(supportTickets).innerJoin(users, ...)
  .orderBy(desc(supportTickets.createdAt));     // no LIMIT
const withThreads = await Promise.all(tickets.map(async (t) => {
  const messages = await db.select({...}).where(eq(supportTicketMessages.supportTicketId, t.id));
```

2 queries today, **2N** at scale, and the base query is unbounded — every support ticket ever opened, each pulling its whole message thread, into one page render. Classic N+1 plus an unbounded read.

**Fix.** `.limit(100)` on the base query and batch the thread fetch with `inArray(supportTicketMessages.supportTicketId, page.map(t => t.id))`, grouping in JS.

### P2 — Finance-trend aggregation buckets six months in JS — **HIGH**
`lib/queries/doctor.ts:1113-1167`

`getPracticeFinanceTrend` selects every approved transaction the practice has *ever* made (no date filter, no limit), then buckets into 6 months in JavaScript. The `months = 6` parameter is applied only after the data is in memory. Linear in ledger history forever, and it runs on the dashboard chart for both the web page and `app/api/mobile/admin/home/route.ts:52`.

**Fix.** Add `gte(transactions.date, sixMonthsAgo)` and group in SQL (`GROUP BY DATE_FORMAT(date,'%Y-%m')` with `SUM(CASE WHEN type=1 …)`). The existing `idx_tx_user_date` then serves it.

### P3 — Bulk-import and bulk-save loops are serial N+1 — **HIGH/MEDIUM**
Three sites, each a bulk path processing rows serially:

- `app/super-admin/masters/actions.ts:206-235` — `for (const r of rows)` over up to 1000 rows, one dup-check `select` **plus** one `insert` each: ~2000 sequential round-trips for one import.
- `app/doctor/schedule/actions.ts:277` and `:328` — nested `for (const day) { for (const sessionType) }`: up to 7 × 4 = 28 select+write pairs per schedule save.
- `app/doctor/staff/actions.ts:294-330` and `app/admin/staff/actions.ts:308` — one select **plus** one upsert per staff row on an attendance-grid submit.

**Fix.** One `inArray` pre-check to build a `Set` of existing keys, then a single multi-row `insert(...).values([...])` — with `onDuplicateKeyUpdate` for the upserts. This eliminates the selects and collapses the writes to one statement per table.

### P4 — Unbounded list queries pulling large text columns — **MEDIUM**
Confirmed (each `orderBy` with no `.limit`), ranked by growth risk:

- `lib/queries/doctor.ts:579-602` `getFollowUps` — **every consultation row for the scope**, with the `followUpDate` filter applied in JS rather than SQL. Pulls the whole consultation history to render one list.
- `lib/queries/doctor.ts:860-889` `getHomeVisits` — all `caseType='home_visit'` appointments ever.
- `lib/queries/doctor.ts:53-56` `getDoctorPatients` — every patient of a doctor, unpaginated, and it backs **two CSV exports** (which also include `aadhaar_no`).
- `lib/queries/doctor.ts:240-284` `getPatientById` — uses `db.select()` (full rows) on both appointments and consultations for one detail view, pulling every `text` column: `medicalHistory`, `privateNotes`, `labResults`, `diagnosisNote`, `medicationsNote`. Select the summary columns and load the full record on demand via `getConsultationForPdf`, which already exists for exactly this.
- `lib/queries/super-admin.ts:378-380` `getAllBlogs` — selects `blogs.content` (full article bodies, a `text` column) into a **list** query.
- `lib/queries/super-admin.ts:334-352` `getMasterData` — full rows where `MasterRow` needs only `id/name/strength/form/unit`.
- `lib/queries/admin.ts:481-486` `listManagerUsersInScope` — pulls *every manager on the platform* to compute "unassigned".

**Fix.** Project only needed columns and paginate the growth-prone ones.

### P5 — Missing indexes on hot predicates — **MEDIUM**
| Predicate | Schema state | Fix |
|---|---|---|
| `appointments.clinicId` (`lib/queries/analytics.ts:70,219,331`; `lib/queries/admin.ts:765`) | No index on `clinic_id` | `(clinic_id, date)` — equality on the tenancy key, range on date |
| `notifications` (`eq(userId)` + `orderBy(createdAt desc) limit 50`, and the unread count) | Three **separate** single-column indexes; optimizer picks one then filesorts | `(user_id, is_read, created_at)` — makes the ORDER BY an index walk |
| `sos_requests` (`eq(patientId)` + `eq(status,'pending')` + `orderBy(createdAt desc) limit 1`) | Only separate `status` and `patient_id` indexes | `(patient_id, status, created_at)` — hottest emergency write path |
| `messages` (`eq(chatRoomId)` + `orderBy(timestamp)` limit 200) | All single-column | `(chat_room_id, timestamp)` — chat is the highest-fan-out table in the app |
| `users` (`eq(role)` + `created_at` range; `referenceRoleId` + `orderBy(createdAt)`) | No `role` index | `(role, created_at)` and `(reference_role_id, created_at)` |

Note also `idx_tx_type_status_user (type, status, user_id)` is in the **wrong order** — no query filters type then status then user; the pattern is always `user_id` first. Swap to `(user_id, type, status)` or drop it.

### P6 — Leading-wildcard `LIKE` search on PHI tables — **MEDIUM**
Eight sites use `%term%` patterns unusable by an index, four of them on typeahead: `lib/queries/doctor.ts:216-220` (`getDoctorPatients` — name/phone/email, patient PHI, backs two exports), `:695-698`, `:958-961`, `lib/queries/super-admin.ts:279-283`, `app/api/medicines/search/route.ts:29`, `app/api/doctor/test-bookings/suggestions/route.ts:38-39`, and both export routes (`app/api/doctor/appointments/export/route.ts:38,41`, `app/api/doctor/patients/export/route.ts:25`).

**Fix.** Immediate: add an `escapeLike` helper (so `%`/`_` in the term can't distort the scan) and require a 2-char minimum. Structural: a FULLTEXT index with `MATCH … AGAINST`, or prefix-only patterns (`term%`) which the existing B-tree can serve. Do **not** add a plain B-tree index for `LIKE '%x%'` — it will not be used.

### P7 — Notification preference lookup per recipient — **MEDIUM**
`lib/notifications.ts:155-171` does one `users` lookup per recipient, and callers fan out per-recipient in loops (`lib/dispatch/actions.ts:303-308`). It is `void`-ed so it doesn't block the response, but an SOS broadcast to 25 nearby doctors means 25 uncorrelated writes racing for the pool — at the worst possible moment. The code's own comment acknowledges this ("batch/queue senders should cache the pref map").

**Fix.** Fetch the preference map once with `inArray(users.id, recipientIds)` and pass it into the loop.

### P8 — Pool and transaction hygiene — **LOW**, with one correction
`lib/db/index.ts` — the singleton pattern is correct (the `globalThis` cache prevents dev-HMR pool multiplication; there is no per-request instantiation anywhere). But **`queueLimit: 0` means *unbounded*** — no queue cap at all — while the comment on line 23 claims "Cap the queue so a DB outage fails fast instead of unbounded memory growth." The comment describes behaviour the configured value does not implement. Set `DB_POOL_QUEUE_LIMIT` to a real number (100) or correct the comment. Also consider `enableKeepAlive: true` and `idleTimeout: 30_000` for managed MySQL behind the `DB_SSL` path.

**Two things I checked that are clean:** across all **29** `db.transaction(async (tx) => …)` blocks, **external I/O inside a transaction: zero**. Every side effect is correctly hoisted below the commit (e.g. `app/doctor/billing/actions.ts:140-146`, `app/patient/appointments/actions.ts:186-215`). And no synchronous `fs` in any request path.

The booking row lock (`select … for("update")` on the doctor's `users` row, `app/doctor/appointments/actions.ts:350`) is a correct correctness-first choice, though it serialises all of a doctor's bookings through one row; if bookings get hot, narrow it to the matching `appointments` rows served by `appointments_doctor_id_date_time_index`.

### P9 — Schedule save and masters import are not transactional — **MEDIUM (integrity)**
`app/doctor/schedule/actions.ts:277-375` applies up to 28 statements with no surrounding transaction, so a failure at day 5 leaves days 1-4 committed with no atomicity and no rollback. Same shape at `app/super-admin/masters/actions.ts:206-235`. This is a correctness bug that would also be fixed by the batching in P3.

### P10 — SSE and coordinate notes — carried forward, verified
SOS hub streams are capped at 2 per doctor with oldest-eviction (`hub.ts:62-78`), cleanup on abort is correct, and no leak on disconnect. `sos_offers (sos_request_id, doctor_id)` is already covered by its unique index. `sos_requests`/`sos_cases` coordinates are DECIMAL after migration 0025 — but see V4 for the tables that still aren't.

---

## 4. Robustness & Error Handling

### R1 — Test suite is green and meaningful
`npm test` → **150 pass / 0 fail**, 25 test files. More importantly the tests are load-bearing rather than decorative: `fulfillment-idempotency.test.ts` DB-backs a real two-call race and asserts identical expiry; `razorpay-signatures.test.ts` covers the raw-body-vs-reserialized trap and the payment-id-swap attack; `weekdayOf` pins the UTC-fix regression.

Three real gaps remain on the money and identity paths: no test covers the **webhook route** end-to-end (only its HMAC helper), none asserts `payment.status === "captured"` is enforced, and **no test covers the admin-tier expiry bypass (V3)** or the unauthenticated action (V1).

### R2 — Error handling is well-executed
Zero `catch {}` swallowing in `app/api/**`; zero `console.log` in `app/`/`lib/` (the 20 `console.error` calls are deliberate and, post-remediation, include the new structured `lib/security/logger.ts`). `void`-prefixed fire-and-forget writes are used consistently with comments explaining the fail-*open* choice. `lib/security/audit-log.ts` no longer swallows silently — a failed audit write is logged loudly, and `getClientIp()` degrades independently so a missing IP doesn't lose the row.

`app/error.tsx` is a client boundary that shows the digest for support correlation; per-segment error boundaries exist for all six panels.

### R3 — Logging coverage
`phiRead` now records prescription, patient-photo and consultation reads — the right instinct. The remaining gap is that there is **no structured sink** (single-line JSON to stdout), no correlation id, and no alerting on a rising swallow counter. For a PHI system the audit trail to a tamper-evident sink is still an operator duty from the code's own docstring.

### R4 — Health check is thin for a full-disk failure mode
`/api/health` checks the DB only. A read-only `storage/uploads` breaks photo and lab-report serving while health stays green — and the storage-writability probe was one of the items the prior audit marked done; I did not find it, so it appears not to have landed. Worth re-checking.

### R5 — Edge cases in the newest code are handled well
I read the three new untracked Sos routes closely. `patient/sos/status/[id]` validates integer + positive, enforces ownership with an indistinguishable 404, expires stale requests inline, and fires a late-joiner sweep. `doctor/sos/feed` applies the TTL cutoff to offers. `patient/available-slots` validates the date format with a regex before `new Date(...)` — a real class of bug prevented — and the doctor *exists and holds the doctor role* before querying.

### R6 — The `REDIS_URL` dangling reference is a maintainability trap
`lib/config.ts:30-33` exports `REDIS_URL` and `IS_MULTI_INSTANCE_READY`, and `lib/security/rate-limit.ts:9` references a `RedisRateLimiter` that **does not exist**. Neither symbol is read anywhere. Multi-instance is genuinely unimplemented (the hub's `globalThis` registry and the module-level `buckets` Map confirm the single-instance design), and the deploy plan is honest about the constraint — but a developer scaling up will look for the code that doesn't exist. Either implement it and gate `IS_MULTI_INSTANCE_READY`, or state plainly that it is documentation-only.

One correctness detail worth preserving: the failure is confined to *lost live notifications*, not duplicate or lost offers, because `discovery.ts` sweeps per-instance and the `UNIQUE(sos_request_id, doctor_id)` constraint keeps the DB outcome correct.

---

## 5. Technical Debt & Maintainability

### D1 — No mechanical guard that a server action carries authorization — **MEDIUM**
V1 is the class of defect worth engineering against rather than fixing case-by-case. `scripts/check-permissions.mjs` already proves the pattern works (it fails a build when a permission name referenced in a route map isn't seeded), but no equivalent checks `actions.ts` files. The vendor route (V5) was missed for the mirror-image reason: a scan over route files cannot see a server action.

**Fix.** Two new check scripts, both cheap and in the established style:
- every `export async function` in a `"use server"` file imports at least one guard from `lib/auth/*`, or is listed in an explicit allowlist with a reason;
- every public/token-authenticated write path calls a rate limiter.

Also worth grepping for now: any exported action accepting `doctorIds`, `clinicIds`, or a scope-shaped array as a parameter. I found exactly one other shape worth noting — `app/admin/staff/actions.ts:326` lets an owner link *any* existing doctor account to their clinic, granting read/write over another practice's data with no invitation or notification to the pulled-in doctor.

### D2 — Cosmetic and documentation debt — **LOW**
- `.env.example` is missing 3 keys the live env uses (see A4), and `TRUSTED_PROXY_HEADER` is missing from the production checklist even though the plan specifies an nginx proxy and `lib/security/ip.ts` treats it as the *sole* real-IP source. Without it, per-IP limits collapse into one shared `"unknown"` bucket and every audit row records no source IP — a warning is logged but nothing enforces it.
- Only 2 `TODO`/`FIXME` in 64k LOC, and no `@ts-ignore` at all. That discipline is worth making explicit rather than left implicit.
- Naming and comments are a genuine strength — they explain *why*, cite audit finding ids, and record dead ends. Keep it.

---

## Prioritized remediation plan

Ordered by risk reduction per unit of effort.

| # | Action | Severity | Effort | Why |
|---|---|---|---|---|
| 1 | **Upgrade `next` to 16.4.5 and `zod` to 4.6.6** (V2) | Critical | S | Closes unauthenticated RCE. Non-major bump. Re-run the suite after. |
| 2 | **Fix the unauthenticated consultation action** (V1) | Critical | S | One function, one caller. Unauthenticated PHI read. |
| 3 | **Add the expiry gate to the admin tier** (V3) | High | M | Owner keeps full access on an expired plan; contradicts the product's own promise. |
| 4 | **Gate the vendor upload** (V5) | High | S | One limiter call. |
| 5 | **Allow Razorpay origins in the production CSP** (V6) | High | S | Payments cannot complete today. |
| 6 | **Batch the support-ticket N+1 + add LIMIT** (P1) | High | S | 2 → 2N queries on an unbounded read. |
| 7 | **Bound the finance trend in SQL** (P2) | High | S | Bounded by ledger age; dashboard path. |
| 8 | **Geo: Map the doctor lookup, then DECIMAL + bounding box** (V4) | High | M | Two-part; the first half is a 3-line change. |
| 9 | **Add the 5 missing composite indexes** (P5) | Medium | S | All column orders verified against their predicates. |
| 10 | **Batch the three bulk-write loops** (P3, P9) | Medium | M | Also fixes the missing transactions in the same edits. |
| 11 | **Move the CSRF and throttle checks into the guards** (V9, V12) | Medium | M | Makes both automatic instead of per-route. |
| 12 | **Wrap fulfillment in a transaction** (V10) | Medium | S | Prevents silent permanent denial of a paid purchase. |
| 13 | **Reveal the patient name to the accepting doctor** (V11) | Medium | S | Functional bug, two files. |
| 14 | **bcrypt on the unknown-account login path** (V13) | Low | S | Closes a timing enumeration. |
| 15 | **Scope chat to a practice, or disclose it** (V7) | Medium | M | Cross-tenant confidentiality. |
| 16 | **Align receptionist write scope with read scope** (V8) | Medium | M | G4 restriction currently defeated. |
| 17 | **Add the two action-auth check scripts** (D1) | Medium | M | Prevents classes 1 and 2 recurring. |
| 18 | **Storage-writability probe in `/api/health`** (R4) | Low | S | Marked done previously; verify it landed. |
| 19 | **Fix `.gitignore`, `queueLimit` comment/value, razorpay header order, `.env.example`** (V16, P8, A5, A4) | Low | S | Small independent cleanups. |

**Open by design (unchanged):** Redis-backed rate limiting and SOS pub/sub. Required before any multi-instance deploy; single-instance remains a hard constraint, and `REDIS_URL` is currently documentation-only (R6).

---

## Corrections this report needed

Recording these because an audit that quietly drops its own errors is less trustworthy than one that owns them.

1. **I initially scored the CSRF gap as low** on the reasoning that `request.json()` forces a preflight. Correct for `chat`/`availability`/`summarize`/`email-check` — but wrong as a general conclusion, because `DELETE /api/mobile/session` sends no body and needs no preflight, and `income-expense/export` POSTs caller-chosen ids with a `Content-Type` the attacker can choose. The finding is scored Medium, not Low.
2. **I nearly filed "the mobile namespace uses cookies instead of bearer tokens" as a vulnerability.** On inspection it is deliberate: the native client authenticates by session cookie so the web and native surfaces share one session model. The real issue is the *undocumented* boundary between cookie-honoring and bearer routes, not the choice itself.
3. **The prior audit's "varchar coordinates — Medium" finding is more serious than its severity implies**, because the tables it flagged as "migrated to DECIMAL, done" are not the tables the discovery query scans.

---

## Verification notes — what I checked and how

| Claim | Method |
|---|---|
| Prior audit's remediation claims still hold | `npm test` (150/150), `tsc --noEmit` (0 errors), re-read each cited file/line |
| Dependency state | `npm audit --omit=dev --json`; declared vs locked versions read from `package-lock.json` |
| No secret in git | `git ls-files` (622 files) grep for provider key formats + hardcoded `AUTH_SECRET=`; `git rev-list --all --objects` filtered for `.env`; `git log --all -S"AUTH_SECRET="` |
| `audit.html` not a leak | Read its `AUTH_SECRET` mentions (lines 330, 377, 690) — prose describing the fixed flaw; no credentials or PHI; `git check-ignore` → un-ignored |
| V1 unauthenticated action | grep of the file for 6 guard names → 0; confirmed `"use server"`; confirmed only one caller and that it derives scope correctly; `git log` → commit `aac9456` |
| V3 plan gating | grep `isTrialExpired` across the 18 mobile-admin routes → 0; read the admin branch of `requireWriteScope` and `requireAdminPermission` |
| V4 varchar coordinates | read `lib/dispatch/geo.ts:62-103`, then `lib/db/schema.ts:65-66, 524-525`, then the `ALTER TABLE` list in `drizzle/0025` |
| V5 missing throttle | grep `authRateLimit` in the vendor action → 0; read `randomToken()` for token entropy |
| V6 CSP | read `buildCsp` directive by directive; traced the Razorpay script injection path; grep for any Razorpay origin in the CSP |
| Every API route has auth | grep of all 122 route files for the real guard names — only 3 unguarded (public file, health, consent slug), all correct by design |
| No external I/O inside transactions | grepped all 29 `db.transaction` bodies for awaits of non-DB operations → 0 |
| Vendor upload concurrency | read the conditional-update `WHERE` and its `affectedRows` check |
| SOS accept race | read the compare-and-swap and traced every writer of `sos_requests.status` |
| Production CSP correctness | read `proxy.ts` in full and confirmed `unsafe-inline` is dev-only |

**Not verified by execution:** no live MySQL was queried, so the query-shape and N+1 findings come from source reading, not `EXPLAIN` output. No load or penetration testing was performed. The index recommendations should be validated with `EXPLAIN` before being applied, since MySQL's optimizer may prefer a different composite than the one predicted here.

**Subagent-delegated verification:** the payments audit, the DB/performance audit, the secrets/config audit, and the SOS dispatch audit were each run as separate deep-dives; every finding carried into this report was re-verified against the source by me before inclusion, and anything I could not personally confirm is marked as such or omitted.
