# RBAC — Permissions Matrix

**Enforcement layers:** (1) `proxy.ts` session gate, (2) layout/route maps (`DOCTOR_ROUTE_PERMISSIONS`, `ADMIN_ROUTE_PERMISSIONS`, `DOCTOR_ONLY_PATHS`), (3) server-action guards (`requireRole`, `requireWriteScope`, ownership scoping), (4) API route guards (`requireApiRole`), (5) `check:permissions` + `check:storage` scripts. **Frontend nav-hiding is never the security boundary** — every server action re-checks.

Legend: ✅ allowed · ➖ read-only · — denied · ⚠ owner-only route · (G) grantable per user

## 1. Module × role matrix

| Module / capability | Super Admin | Owner (admin) | Manager | Doctor | Receptionist | Patient |
|---|---|---|---|---|---|---|
| Businesses CRUD / approve registrations | ✅ | — | — | — | — | — |
| Masters (symptoms/meds/tests CMS) | ✅ | — | — | — | — | — |
| Packages & platform payments | ✅ | buy | buy | — | — | — |
| Audit logs | ✅ | — | — | — | — | — |
| Support queue (all tenants) | ✅ | create | create | create | create | (mobile) |
| Clinics CRUD | ✅ | ✅ | — | own schedule | — | — |
| Staff & manager lifecycle | ✅ | ✅⚠ | (G) create staff | (G) staff mgmt | — | — |
| Roles/permissions assignment | ✅ | ✅⚠ | — | (G) own staff perms | — | — |
| Schedule (doctor schedules) | ✅ | ✅ | (G) | ✅ full | ✅ full | — |
| Appointments: list | ✅ | ✅ | (G) | ✅ | ✅ | own |
| Appointments: create/edit/cancel | ✅ | ✅ | (G) | **— (invariant A)** | ✅ | own cancel/reschedule |
| Appointments: complete | ✅ | ✅ | (G) | ✅ | ✅ | — |
| Registrations (patient records) | ✅ | ✅ | (G) | ➖ | ✅ | — |
| Consultations view/record | ✅ | ✅ | (G) | ✅ | ➖ (Dec grant) | own view |
| Prescriptions (create) | — | — | — | ✅ | — | view own |
| Follow-ups create / work | ✅ | ✅ | (G) | ➖ work only | ✅ | view own |
| Test bookings | ✅ | ✅ | (G) | ✅ | ✅ | view own |
| Home visits / online consults | ✅ | ✅ | (G) | ✅ | ✅ | view own |
| Billing create/edit/approve/print | ✅ | ✅ | (G) | own bills (G) | (G) | view own + pay |
| Income/expense (legacy) | ✅ | ✅ | (G) | own (G) | — | — |
| Shop / inventory | ✅ | ✅ | (G) | (G) | (G) view | — |
| Chat | ✅ | ✅ | (G) | ✅ | (G) | with doctor |
| SOS dispatch | ✅ | — | — | ✅ respond | — | ✅ trigger |
| Find a Doctor / self-book | — | — | — | — | — | ✅ |
| Clinical Reference | — | — | — | ✅ | — | — |

## 2. Per-role CRUD + approval + ownership summary

**Super Admin** — C/R/U/D on all platform entities; approve business registrations; view audit; manage masters/CMS. Data visibility: all tenants. Restrictions: does not practice clinical work; no tenant billing.

**Owner (admin)** — full CRUD within own businesses; approves staff/manager grants; billing approvals; ledger oversight. Visibility: owned businesses only (scope-enforced). Restrictions: cannot touch other tenants; owner-only routes flagged `ownerOnly`.

**Manager** — delegated module subset (grant-time fixed + editable); visibility: assigned clinics only; restrictions: cannot manage owners, roles beyond grants, or other managers' clinics.

**Doctor** — clinical read/write on own + membership clinics; completes appointments; never books/edits/cancels (server-enforced); creates prescriptions/consultations; manages own schedule, profile, staff **if granted**; visibility: own patients + own clinical data.

**Receptionist** — front-desk surface inside the rewritten `/receptionist/*` space: schedule, registrations, appointments (full), test bookings, follow-ups, home visits; visibility: assigned clinics; restrictions: no doctor-only surfaces (emergency, reference, consult-pdf), no clinical record writes.

**Patient** — own data only: book (via Find a Doctor), view appointments/prescriptions/bills/records, pay, SOS, chat. Restrictions: no cross-patient read (enforced per-query by patientId scoping).

**Vendor** — token-gated upload page only; vendors are doctor-scoped records (D5 pending).

## 3. Backend enforcement verification status

| Layer | Verified by | Status |
|---|---|---|
| Route maps | `npm run check:permissions` | ✅ passing |
| Storage paths | `npm run check:storage` | ✅ passing |
| Server actions | manual review + former scope tests (deleted) | ⚠ Phase 1 restore |
| API routes | `requireApiRole` on every route [C pattern] | ⚠ spot-verified |
| Cross-tenant scoping | `lib/auth/scope.ts` used by all scoped queries | ⚠ was test-enforced; tests deleted |

## 4. Gaps & recommendations

1. **[C]** No automated action-permission guard → build `check:actions` (Phase 1).
2. **[R]** Verify "grant only what you hold" rule in every staff/roles action.
3. **[C]** Accountant/Nurse roles unused → D8.
4. **[R]** Session revocation coverage on role downgrade — verify all downgrade paths revoke sessions.
5. **[R]** Mobile device tokens: confirm logout/deactivation clears tokens.
