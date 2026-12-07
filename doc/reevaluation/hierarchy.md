# Hierarchy — Organization, Users, Roles, Modules

## 1. Organization hierarchy

```
Platform (Skoracare)
└── Business (businesses row; one owner user, role "admin")
    ├── Clinic A (doctor_clinics row via business_clinics)   ← operational unit
    │   ├── Manager(s) (clinic_managers)
    │   ├── Receptionist(s) (receptionist_clinics)
    │   ├── Doctors (practice here; memberships)
    │   └── operational data: appointments, bills, expenses, assets…
    └── Clinic B …
```
- A clinic belongs to exactly one business (`business_clinics.clinic_id` UNIQUE) ✅
- Owner sees everything of owned businesses; manager sees assigned clinics only; doctor sees own + membership clinics; receptionist sees assigned clinics ✅ (`lib/auth/scope.ts`)
- Patients are platform-level users (not tenant-scoped) — they relate to clinics through appointments/bills ⚠️ document as deliberate

## 2. User hierarchy & lifecycle

| Stage | Mechanism | Actor |
|---|---|---|
| Owner created | business-registration approval (or super-admin create) | Super Admin |
| Manager created | `createManager` (grants module parents + action children) | Owner |
| Doctor created | signup (self, becomes practice owner), super-admin doctor create, or clinic staff add — all attach Doctor role + `DEFAULT_DOCTOR_MODULE_PERMS` | various |
| Receptionist created | clinic staff management | Owner/Manager |
| Patient created | public signup with OTP; family members sub-accounts | Patient |
| Owner-is-also-doctor | `users.is_also_doctor` + doctor membership (Dec 2026, migration 0041) | Super Admin/Owner |
| Deactivation | `is_active` flags + session revocation [R verify coverage] | Owner/Super Admin |

## 3. Role hierarchy

**Code-recognized roles** (`lib/auth/user.ts`): `super_admin`, `admin` (owner), `manager`, `doctor`, `receptionist`, `patient`. Vendor is handled by token-gated surfaces, not `UserRole`.

**DB role catalogue** (seed): Super Admin, Doctor, Receptionist, Accountant, Nurse (+Manager created at runtime). **Accountant/Nurse have no code surface [C]** → decision D8 (seed them out or build surfaces).

Role precedence (who may manage whom):
```
super_admin ▶ admin ▶ manager ▶ receptionist        (staff management chain)
super_admin ▶ admin ▶ doctor                        (doctor lifecycle)
platform ▶ all                                      (support, audit, packages)
```
Rules: a role may only grant permissions it holds [C — verify in staff actions]; owners cannot be downgraded by their own managers; super-admin actions are outside tenant scope.

## 4. Permission hierarchy

Two-level spatie-style catalogue: **module parent** (e.g. `appointments`) → **action children** (`appointments-create`, …). Grants live in `role_has_permissions` (role templates) and `model_has_permissions` (per-user overrides). `getUserPermissions` expands child→parent so UI checks on parents work when only children are granted.

Grant templates (as seeded, verified Dec 2026):
- **Super Admin:** all modules
- **Doctor (clinical core):** dashboard, appointments (list+complete only — invariant A), schedule (full), follow-up (list+status), support
- **Receptionist:** dashboard, schedule (full), registrations (full), appointments (full incl. create/edit/cancel/complete), test-booking (full), follow-up (full), home-visit (full), shop-view
- **Accountant:** income-expense (list+export), billing (list+print) — *unused in code*
- **Manager:** whatever the owner grants at creation (module parents + children)
- **Owner (admin):** implicit owner bypass for own business on owner-only routes; otherwise permission-driven

## 5. Module hierarchy (navigation = responsibility, not technology)

```
/super-admin   Businesses · Clinics · Doctors · Users · Masters · Categories · Blogs ·
               Payments · Email Setup · Settings · Audit Logs · Support · Landing CMS
/admin         (owner+manager, permission-adaptive)
               Business:   Upcoming Appointments · Consultations · Online Consultations ·
                           Home Visits · Test Bookings · Follow-ups
               Money:      Patient Billing · Income/Expense (legacy) 
               People:     Patients · Staff · Managers · Roles/Permissions
               Ops:        Schedule · Clinics · Shop · Chat · Support · Notifications · Settings
/doctor        (doctor + receptionist)
               Clinical:   Appointments · Consultations · Online Consultations · Home Visits ·
                           Test Bookings · Follow-ups · Emergency · Patients
               Money:      Patient Billing · Income/Expense
               Ops:        Schedule · Staff · Roles · Shop · Chat · Support · Reference · Consult (PDF)
               Me:         Profile · Settings · Notifications
/patient       Dashboard · Find a Doctor · Appointments · Prescriptions · Test Reports ·
               My Bills · My Health Records · Emergency · Notifications
```
(Doctor-only surfaces — emergency, reference, consult-pdf — are enforced by `DOCTOR_ONLY_PATHS`; receptionist gets the doctor shell minus those.)

## 6. Data hierarchy / ownership

| Data | Owned by | Visible to |
|---|---|---|
| Business profile, GSTIN, commission | owner | super admin, assigned managers (read) |
| Clinic schedule/assets | clinic staff (write) | clinic roles |
| Appointment | creating actor's clinic | doctor assigned, patient, clinic staff |
| Consultation/PHI | doctor + clinic | patient (own), owner/manager (scope), audited |
| Bill/ledger | business | owner, manager (finance perms), doctor (own) |
| SOS case | patient + responding doctor | platform ops |
| Support ticket | author + super admin | tier admins |

## 7. Approval hierarchy

Public → Super Admin (business onboarding) · Staff → Owner (expense/bill approvals) · Patient request → Doctor (refills) · System → cron (SOS expiry) · Platform → webhook (packages).

## 8. Complexity assessment

The hierarchy is **one level deeper than the product needs** in exactly one place: clinic entity (D2). Everything else is two clean tiers (platform → business → clinic) plus role-based delegation. No additional hierarchy layers are recommended; the manager layer should stay optional per business (it already is).
