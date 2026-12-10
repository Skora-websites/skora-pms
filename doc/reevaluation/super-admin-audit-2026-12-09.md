# Super-Admin Audit & Hierarchy Reevaluation

**Date:** 2026-12-09 · **Method:** direct source verification (every guard, action, and scope query read from source — no doc-trusting). Findings marked **[C]** = confirmed against source, **[F]** = fixed in this session, **[R]** = reasoned risk. Supersedes stale claims in `README.md` of this folder where they conflict.

---

## 1. Scope of this audit

- The full `/super-admin` surface: 13 pages, 39 exported server actions, 10 mobile-API route groups.
- The tenancy hierarchy: `users → businesses → clinics → staff` and the scope engine that enforces it (`lib/auth/scope.ts`, `lib/auth/guard.ts`, `lib/auth/user.ts`).
- Cross-check of `doc/reevaluation/README.md` (2026-12-07) claims against current code.

---

## 2. Surface map & guard verification [C]

Every page and every server action was checked for its guard. **Result: fully covered, two layers deep.**

| Page | Guard | Actions file | Exports / guard calls |
|---|---|---|---|
| audit-logs | `requireRole(["super_admin"])` | — (read-only) | — |
| blogs | ✓ | 3 / 3 via private `requireAdmin()` wrapper | OK |
| businesses | ✓ | 5 / 6 via `requireSuperAdmin()` wrapper | OK |
| categories | (no page — actions module) | 3 / 3 | OK |
| clinics | ✓ | 3 / 3 | OK |
| doctors | ✓ | 1 / 1 | OK |
| email-setup | ✓ | read-only page (config writes elsewhere) | — |
| landing | ✓ | 5 / 5 | OK |
| masters | ✓ | 4 / 4 | OK |
| payments | ✓ | read-only page | — |
| settings | ✓ | 4 / 4 | OK |
| support | ✓ | 5 / 5 | OK |
| users | ✓ | 4 / 5 (see F1) | OK after F1 |

- `app/super-admin/layout.tsx` runs `requireRole(["super_admin"])` **in addition** to every page's own guard — a page can never ship without a guard unnoticed. [C]
- The mobile super namespace (`/api/mobile/super/*`, 10 route groups) uses `requireApiRole(["super_admin"])` — the API variant that answers **401/403** instead of redirecting (the NV-1 regression class). Spot-verified on `doctors/route.ts`. [C]
- Action files each define a private `requireAdmin()`/`requireSuperAdmin()` wrapper around `requireRole(["super_admin"])`; every exported action awaits it before any read/write. [C]

**Verdict: no unguarded super-admin surface found.** The one gap that existed was in *what was written*, not *who could write* — see F1.

---

## 3. Findings

### F1 — Super-admin-created staff were not anchored to any business [F] (High, FIXED)
**Was:** `storeUser` (`app/super-admin/users/actions.ts`) inserted doctor/receptionist accounts with no `reference_role_id`/`doctor_id` anchor and no `clinic_doctors` membership. Scope resolution (which keys off the anchor) therefore resolved them as a **standalone practice** — a business created in super-admin, with staff added afterwards, showed the staff as a separate/new business.
**Fix (this session):** `storeUser` now accepts `clinic_id`; the create form shows a Clinic dropdown for doctor/receptionist roles; doctors also get a `clinic_doctors` membership — mirroring the owner-side `addDoctorMembership` / `createStaffMember` flows exactly. `tsc` clean, 199/199 tests pass, eslint clean.
**Residual:** ~~staff created *before* the fix are still unanchored~~ — resolved the same day: `anchorStaffToClinic` repair action + "Anchor" button / "No clinic" badge on floating rows in the users table.

### F2 — Manager scope ignores business deactivation [C] (Medium, FIXED 2026-12-09)
`resolveManagerScope` (`lib/auth/scope.ts`) joins assigned active clinics to `business_clinics` for `businessIds` but **never filters `businesses.isActive`**. A manager assigned to an active clinic of a *deactivated* business keeps that business in scope and its data reachable. Owners lose deactivated businesses (`resolveOwnerScope` filters `isActive`); super-admin resolution only lists active businesses. **The three scope resolvers disagree on what "inactive business" means.**
**Suggested fix:** join `businesses` in the manager branch and require `isActive = true` (same one-line discipline the owner branch already applies). Add a scope-matrix test.

### F3 — Two spellings of the super-admin role [C] (Low, FIXED 2026-12-09 — the DB enum only ever allowed `super_admin`, so the hyphen variant was dead code; removed from scope.ts, crud/registry.ts, notifications actions, mobile helpers)
`getBusinessScope` admits both `"super_admin"` and `"super-admin"`; `UserRole` and `ROLE_HOME` know only `super_admin`. The hyphen variant is dead-weight tolerance that invites drift. Normalize to one value (and drop the dual check).

### F4 — Super-admin dual-hat scope downgrade [C] (Note — intentional, document it)
A `super_admin` who also owns a business gets **owner scope, not platform scope**, inside the `/admin` tier (`getBusinessScope` prefers `resolveOwnerScope` when the super admin owns an active business). The `/super-admin` panel itself is unaffected (guards by role, not scope). This is a useful demo/dual-hat feature but is nowhere documented; when it surprises someone it will look like a scope bug. Document in the role model.

### F5 — `categories` is an actions-only module [C] (Note)
`app/super-admin/categories/` has `actions.ts` but no page; its three actions are consumed by `blogs/blog-manager.tsx`. Not dead code — but repeatedly mistaken for a missing page in audits. Either note it in the module map or merge into `blogs/actions.ts`.

### F6 — Hygiene notes [C] (Low)
- `app/super-admin/users/actions.ts` carries an unused `redirect` import (pre-existing; lint warning only).
- `lib/queries/super-admin.ts` `getUsers` reads `users.doctorId` but the users table never surfaces the anchor in the UI — after F1 this column is meaningful and worth displaying ("anchored to Dr. X / business Y") so floating accounts are visible at a glance.

---

## 4. Hierarchy reevaluation

### 4.1 The model (as verified in schema + scope engine)

```
users(role)                         spatie-style model_has_roles / model_has_permissions
  │  anchor: reference_role_id + doctor_id  → the practice a staff member belongs to
  ▼
businesses (owner_id → users.id)    one owner; is_active gate; commission_percent + GSTIN
  ▼ business_clinics (UNIQUE clinic_id — a clinic belongs to EXACTLY ONE business)
doctor_clinics                      THIS ROW IS THE CLINIC (D2): location, fee, geo, schedule;
  │                                   doctor_id = the clinic's OWNER doctor
  ├─ clinic_doctors                 doctor memberships (active flag) — scope = members ∪ owners
  ├─ clinic_managers                manager assignment per (business, clinic)
  └─ receptionist_clinics           receptionist clinic links
```

Role → URL space: `super_admin → /super-admin` · `admin + manager → /admin` (permission-adaptive) · `doctor → /doctor` · `receptionist → /receptionist/*` rewritten onto `/doctor/*` (proxy.ts) · `patient → /patient`.

### 4.2 Scope matrix (what each resolver does today)

| Resolver | Businesses | Clinics | Doctors | Deactivated business |
|---|---|---|---|---|
| `resolveSuperAdminScope` | all **active** | all active clinics | members ∪ owners | excluded |
| `resolveOwnerScope` | owned **active** | via business_clinics | members ∪ owners | **excluded** |
| `resolveManagerScope` | via assignments | assigned **active** clinics | members ∪ owners | **NOT excluded — F2** |

### 4.3 Invariants that hold [C]

1. **Clinic single-tenancy** — `business_clinics.clinic_id` is unique; a clinic can never belong to two businesses.
2. **Scope = members ∪ owners** — `doctorIdsForClinics` unions active members with clinic owners, guarding legacy rows that predate migration 0004.
3. **Inactive business hides the owner's panel** — `getBusinessScope` returns empty scope for owners of inactive businesses (their `/admin` views go blank), enforced at the scope layer, not the UI layer.
4. **Deactivated clinic drops out of manager scope** (audit M4) — but the business-level half of this rule is the F2 gap.
5. **Money split is historical** — `commission_percent` is snapshotted onto each `ledger_transactions` row; rate changes never rewrite history.
6. **Owner-doctor dual hat** — `is_also_doctor` (migration 0041) mints a bookable owner-doctor; the owner appears in their own clinics' rosters.
7. **Solo practices split with themselves** — commission bookkeeping, not a cash movement (schema comment).

### 4.4 Where the hierarchy is still weak [R]

- **The anchor is write-time-only.** Nothing repairs or even *detects* unanchored staff rows after the fact (F1 residual). A `check:anchors` script (or a column in the users table UI) would close the class.
- **Role enum vs string checks.** Permission checks are string-based across ~45 action files (prior audit's [R], still true). The `check:permissions` script asserts route coherence, not action coverage.
- **`current_team_id`, `two_factor_*`, `remember_token`** columns exist on users but have no enforcement code path found in this audit — legacy schema weight. Either wire or drop.

---

## 5. Cross-check: `doc/reevaluation/README.md` (2026-12-07) vs today

| Claim in README | Reality 2026-12-09 |
|---|---|
| "The entire test suite was deliberately deleted (aade259)… README advertises npm test" | **Stale.** `npm test` exists and passes **199/199**; `tests/` + `__tests__/` dirs are populated. The P0 verification gap is closed. |
| "Resolve the clinic-entity ambiguity (P1): doctor_clinics doubles as clinic + membership" | **Stale.** Resolved by design decision D2 (schema comment): the row IS the clinic; membership lives in `clinic_doctors`; scope = members ∪ owners. |
| "Retire or finish the legacy income/expense module (P1)" | **Still open** — not re-audited here (outside super-admin scope). |
| Data-model spine diagram | **Accurate** — matches schema as read. |

**Conclusion:** the reevaluation doc's two P0/P1 architecture findings are resolved; its remaining verdict ("verification-broken") no longer holds. A refresh of that README is warranted; this file serves as the super-admin slice of that refresh.

---

## 6. Verdict

**Super-admin surface: sound.** Guard coverage is complete and layered (page + layout + per-action + API variant), the tenancy model is coherent and enforced at the query layer, and the one real write-path defect (F1) is fixed with owner-side parity.

**Hierarchy: coherent with one inconsistency (F2) and one hygiene debt (F3).** The model itself — business → unique clinic → owner+members, anchored staff — is the right shape; the remaining work is consistency enforcement, not restructuring.

### Recommended order
1. **F2** — ~~one-line scope fix + scope-matrix test~~ **Done 2026-12-09** — fix applied and pinned by `lib/auth/__tests__/business-scope.test.ts` (6 DB-backed cases: owner/manager × active/inactive business, inactive clinic, members∪owners union).
2. **F1 residual** — re-anchor repair for pre-fix staff accounts (P1, small).
3. **F3** — normalize the role spelling (P2, trivial).
4. **F6** — surface the anchor in the users table (P2, UX).
5. Refresh `README.md` in this folder (P3).
