# Negative Authorization Suite — coverage map

What each suite asserts, and which spec requirement it carries. Every file
runs under `npm test` (the walker picks up `__tests__/**/*.test.ts`).

## Decision core

| Suite | Covers |
| --- | --- |
| `lib/authz/__tests__/matrix.test.ts` | Matrix totality, deny-by-default, module gate, clinical structural rule, patient selfOnly invariant, seed parity, permission-answer mirror (specs/authz-core) |
| `lib/authz/__tests__/negative-authorization.test.ts` | **The full role × area × operation sweep**: every pair outside the matrix answers 403 `AUTHZ_ROLE_DENIED`; module-gate refusals; unknown-role fail-closed; cross-patient 404-equivalent; foreign-id ≡ missing-id; staff scope fail-closed + floor-before-scope ordering; owner/member practice scopes; business scopes; caregiver grants (pair-bound, read-only, revocation); share grants (read across clinics, writes refused, expiry); prescription/structural and refill authority (specs/authz-core, object-access, tenant-isolation) |
| `lib/authz/__tests__/objects.test.ts` | Per-entity ownership adapters, grant edges, tenancy rule |
| `lib/authz/__tests__/authorize.test.ts` | Decision API denials, client-supplied scope inertness |

## Field-level restrictions

| Suite | Covers |
| --- --- |
| `lib/authz/__tests__/fields.test.ts` | Identity fields never generic-writable; clinical fields refuse non-prescribers; financial fields need the financial permission (owner bypass); refusals NAME the field (`AUTHZ_FIELD_DENIED`); zod composition (specs/authz-core — field-level restrictions) |
| `lib/authz/__tests__/financial-authority.test.ts` | Money-moving server actions gate on `requireWriteScope(<financial permission>)` + matrix financial cells |

## Enforcement completeness

| Suite | Covers |
| --- | --- |
| `app/api/__tests__/route-audit.test.ts` | Every API route is classified in the route map (no forgotten guards, no stale entries); in ENFORCE mode every `area` route must reach the decision function (specs/authz-enforcement-coverage) |
| `lib/crud/__tests__/registry-matrix.test.ts` | Registry ⊆ matrix (generic CRUD cannot confer authority the matrix denies); patients never ride generic CRUD |
| `lib/crud/__tests__/crud-escalation.test.ts` | The matrix ceiling refuses registry-wider grants; PUT cannot change role/password/patient-ownership anchor — any tier (privilege-escalation prevention) |
| `lib/authz/__tests__/service-scope.test.ts` | Empty staff scope denied at the decision layer before any query; caller context built from server-resolved scopes only |

## Grant edges / tenancy

| Suite | Covers |
| --- | --- |
| caregiver + share cases inside `negative-authorization.test.ts` | Pair-bound reads, category scoping, revocation-on-next-decision, share expiry, **writes through any grant edge refused (403)** (specs/tenant-isolation) |
| `lib/authz/__tests__/document-clearance.test.ts` | Every download route resolves ownership before streaming; no client-supplied file paths; out-of-scope ids answer the 404-equivalent (specs/object-access) |

## UI parity

| Suite | Covers |
| --- | --- |
| `lib/authz/__tests__/web-parity.test.ts` | Web answer generated from the same matrix; nav module map ↔ matrix module gates agree; hidden controls are UX only — the floor refuses what the nav hides (specs/ui-permission-parity) |

## Sensitive operations

| Suite | Covers |
| --- | --- |
| `lib/dispatch/__tests__/*` | SOS atomic claim (offered-doctor only), claim release, escalation — the accept path no generic authority can reach |
| `lib/auth/__tests__/emr-replay-authorization.test.ts` | EMR writes gate on an authenticated session + the wrapper floor |
| `lib/authz/__tests__/clinical-authority.test.ts` | Source pins: EMR endpoint and certificate issuance reach the matrix; consultation/refill writes doctor-structural |
