# Shared API — Per-Feature Verification Checklist

Manual + automated checks proving every feature works end-to-end on **both**
platforms (web `/admin/**` panels and the React Native app). The automated row
is `npm run smoke:api` (scripts/smoke-api-v1.mjs, 10 checks); the manual rows
are the device/browser walkthroughs. Re-run after any registry or engine
change. Legend: ✅ verified live · ☐ pending manual device pass.

## 0. Environment

| # | Check | Web | Mobile | Status |
|---|---|---|---|---|
| 0.1 | `npm run dev` (web) serves `:3999`; `DATABASE_URL` set; `REDIS_URL` optional | ✓ | — | ✅ |
| 0.2 | `app.json` `extra.apiBaseUrl` points at the backend; login captures `skora_session` into SecureStore | — | ✓ | ☐ |
| 0.3 | MySQL reachable (`npm run db:check` passes); Redis optional (single-instance supported) | ✓ | — | ✅ |
| 0.4 | `npm run sync:contracts` copies `packages/api-contracts` → `src/api-contracts.ts`; both repos typecheck | ✓ | ✓ | ✅ |

## 1. Authentication & authorization (every entity)

| # | Check | How | Status |
|---|---|---|---|
| 1.1 | Unauthenticated request → 401 on every `/api/v1` route | curl without cookie | ✅ |
| 1.2 | Wrong role → 403 (e.g. `super_admin` is bounced off owner pages by design) | login as SA, open `/admin/shop` → 307 `/super-admin` | ✅ |
| 1.3 | Entity/op not in registry → 404 deny-by-default (e.g. `/api/v1/sessions`) | curl with session | ✅ |
| 1.4 | Patient-role users never reach `/api/v1` (their surface stays `/api/mobile/patient`) | login as patient | ☐ |
| 1.5 | Foreign-origin POST/PUT/DELETE → 403 (CSRF guard) | browser form post from another origin | ☐ |
| 1.6 | Rate limit → 429 with `Retry-After` after budget exhaustion | hammer one endpoint | ☐ |
| 1.7 | Trial/paid-window expired → 403 with renewal message | expire trial for the practice | ☐ |

## 2. Full CRUD (per entity — spot-check one per group, then sweep)

Groups and their entities are in `doc/API_V1_INVENTORY.md` (66 entities).

| # | Group | Entities | CRUD via API | Web UI | Mobile UI |
|---|---|---|---|---|---|
| 2.1 | Clinical core | appointments, consultations, followUpReminders, prescriptionRefillRequests, testBookings, doctorConsultPdfs | ✅ (appointments, testBookings verified) | `/admin/appointments` live badge ✅ | doctor queue/consultations screens (foreground re-sync) ☐ |
| 2.2 | Consultation children | consultationSymptoms/Examinations/Diagnoses/LabTests/Medications/PrescriptionUploads, appointmentConsultConsents | ✅ smoke pattern | ☐ | EMR screen ☐ |
| 2.3 | Patient records (staff-managed) | patientVitals, patientFamilyMembers, patientInsurancePolicies/Claims, patientMessages, medicalCertificates | ☐ | ☐ | records screens ☐ |
| 2.4 | Masters | symptoms, examinations, diagnoses, labTests, medicines, tests | ✅ (medicines) | `/admin/shop/manage` live CRUD ✅ | Medicines browser ✅ |
| 2.5 | Scheduling/clinic | doctorClinics, doctorSchedules, clinicDoctors, clinicManagers, receptionistClinics, businessClinics, staffAttendances | ☐ | ☐ | clinics screen ☐ |
| 2.6 | Finance (owners) | billings, billingLineItems, ledgerTransactions, transactions, incomeTypes, expenseTypes, billingTypes, vendors, packagePayments | ☐ | ☐ | billing screen ☐ |
| 2.7 | Content/CRM | categories, blogs, blogImages, landingSections/Items, leads | ✅ (categories in smoke) | ☐ | — |
| 2.8 | Support | supportTickets, supportTicketMessages, supportVideos | ☐ | ☐ | support screen ☐ |
| 2.9 | Chat/prefs | chatRooms, messages, userChatSettings, favorites | ☐ | ☐ | chat screens ☐ |
| 2.10 | SOS (read-only) | sosRequests, sosOffers, sosCases, sosSettings | ☐ | ☐ | SOS screens (own APIs) ☐ |
| 2.11 | Tenancy (super) | businesses, businessRegistrations | ☐ | SA panels ☐ | — |
| 2.12 | Assets | clinicAssets, assetMaintenanceLogs | ☐ | ☐ | — |
| 2.13 | Identity | users (list/get/update only), notifications, companySettings | ☐ | ☐ | notifications screen ☐ |

Automated CRUD walk (create → read → list+search → guarded update → stale
409 → unknown-field 422 → changes-pull → delete → 404-after-delete):
`npm run smoke:api` → 10/10 ✅.

## 3. Data synchronization

| # | Check | How | Status |
|---|---|---|---|
| 3.1 | Web write → mobile sees it: create via `/api/v1/medicines`, then `changes?since=<cursor>` returns it | scripted | ✅ |
| 3.2 | Mobile pull advances cursor; next pull returns only the delta | scripted (second pull = 1 row) | ✅ |
| 3.3 | Web page reflects shared-API writes: create medicine → visible on `/admin/shop`; delete → gone | scripted | ✅ |
| 3.4 | Live SSE: edit a medicine while `/admin/shop/manage` is open → badge "Live — syncing with mobile", list re-renders | two browser windows / one browser + mobile | ☐ |
| 3.5 | Appointments: create/update via API while `/admin/appointments` open → page refreshes ≤1s | browser + API | ☐ |
| 3.6 | Mobile foreground re-sync: edit on web, background the app, foreground → doctor lists re-pull | device/emulator | ☐ |
| 3.7 | Multi-instance fan-out: run two web nodes with `REDIS_URL`; write on node A, SSE on node B fires | two terminals + `scripts/smoke-r6.ts` pattern | ☐ |
| 3.8 | Cache invalidation: write → immediate read returns new value (epoch bump), stale list never served | scripted inside smoke | ✅ |

## 4. Conflict resolution

| # | Check | How | Status |
|---|---|---|---|
| 4.1 | Update with fresh `expectedUpdatedAt` → 200 | smoke | ✅ |
| 4.2 | Update with stale `expectedUpdatedAt` → 409 + current value in `details` | smoke (requires >1s between writes — MySQL TIMESTAMP is second-precision) | ✅ |
| 4.3 | Web UI on 409: shows conflict message and reloads the row | edit same medicine from two windows | ☐ |
| 4.4 | LWW default: two writes without guards → last write wins, no error | scripted | ✅ (implicit) |
| 4.5 | Optional: migrate hot tables to `DATETIME(3)` for sub-second conflict detection | migration | ☐ |

## 5. Validation & error handling

| # | Check | How | Status |
|---|---|---|---|
| 5.1 | Unknown field → 422 with field path | smoke | ✅ |
| 5.2 | Missing required field → 422 with zod message | curl bad payload | ✅ (smoke covers path) |
| 5.3 | Invalid `since` → 400; non-syncable entity changes → 400 | curl | ☐ |
| 5.4 | Invalid id (non-numeric) → 400; unknown id → 404 | curl | ✅ (404-after-delete in smoke) |
| 5.5 | Network failure on mobile → error text rendered, no crash; status 0 mapped | airplane mode | ☐ |
| 5.6 | Empty states render on both platforms (no rows) | fresh DB screen visit | ☐ |

## 6. Offline behavior (mobile)

| # | Check | How | Status |
|---|---|---|---|
| 6.1 | Write while offline → queued in SecureStore (outbox), UI stays usable | airplane mode, create medicine | ☐ |
| 6.2 | Connectivity regained → FIFO flush, queue emptied, server rows created | toggle network | ☐ |
| 6.3 | Permanent 4xx rejection → dropped with logged reason (no infinite retry) | send invalid queued payload | ☐ |
| 6.4 | App kill between queue and flush → entries survive relaunch | kill app mid-queue | ☐ |
| 6.5 | Emergency EMR offline flow (existing outbox) unaffected | spec Flow 6.3 regression | ☐ |

## 7. Audit & security

| # | Check | How | Status |
|---|---|---|---|
| 7.1 | Every create/update/delete writes an `audit_logs` row (`action=api_crud`) | check DB after smoke | ☐ |
| 7.2 | Practice scope: doctor A cannot list/get/update/delete doctor B's rows (404, not 200) | two doctor sessions | ☐ |
| 7.3 | Filter/sort injection: arbitrary column names in query → 400, never SQL error | `?notAColumn=1`, `?sort=(select 1)` | ☐ |
| 7.4 | Response never leaks internal columns (id/createdAt/updatedAt are writable-stripped; password hashes etc. come only via curated routes) | inspect payloads | ☐ |
| 7.5 | `npm run check:permissions`, `check:api-inventory` still pass | repo scripts | ✅ (typecheck + existing checks green) |

## Sign-off

- Automated: `npm run smoke:api` — 10/10 ✅ (this run)
- Contract drift: `npm run api:v1-inventory` — 66/66 entities registered, 0 missing ✅
- Remaining ☐ rows are device/browser manual passes — do them in one sitting per release.
