# Testing Strategy — Skoracare PMS

## 1. Current state [C]

- **No automated tests exist.** Commit `aade259` ("refactor: untangle architecture, normalize db collations, and wipe test suites") deleted `tests/helpers/` (416 lines) and all suites that prior audits counted at 150–180 green.
- `package.json` has **no `test` script**; README still advertises `npm test` and named suites (`lib/queries/__tests__`, `lib/dispatch/__tests__`, `tests/helpers/`) — none exist.
- What does exist: three **guard scripts** (`check:permissions`, `check:storage`, `check:links`) + `db:check` schema assertion + eslint + `tsc --noEmit`. These are lint-class invariants, not behavior tests.

## 2. Why this is the P0

The app holds PHI and moves money. Its authorization model is query-level scoping that was previously **proven** by dedicated suites; those suites were the regression net for fixed criticals (V1 cross-tenant PHI read). Any refactor can now silently break tenant isolation with nothing failing.

## 3. Proposed pyramid (decision D1: recommend option (b))

| Layer | Scope | Tooling | Priority |
|---|---|---|---|
| **L1 Guard scripts** (exists) | route/permission/storage/link coherence + `check:actions` (new) | node scripts, CI | keep, extend |
| **L2 Pure-unit** | scope logic, slot engine, time/parse utils, billing/GST math, validation schemas | `tsx --test` + `--conditions=react-server`, hermetic | **P0** |
| **L3 DB-backed security suites** | doctor/receptionist/manager scoping, consent TTL, dispatch tier/expiry, device tokens — via `tests/helpers` fixtures through the real db singleton | tsx --test, needs MySQL (documented non-hermetic) | **P0** |
| **L4 Core-flow integration** | booking (slot board → action), consultation → prescription, billing → ledger split, registration approval → owner mint, OTP delivery paths | tsx --test against dev DB | **P1** |
| **L5 API contract smoke** | mobile route sanity (auth 401s, shape) for the RN contract | scripted curl/tsx | P2 |
| **L6 E2E/browser** | the five golden journeys (book, consult, bill, SOS, approve business) | Playwright (new dev dep — the only proposed addition) | P2 |
| **L7 Load** | SOS dispatch + slot polling under load | k6/autocannon ad hoc | Phase 7 |

## 4. Conventions to restore/adopt

- Fixtures write through the real `db` singleton and sweep `@fixture.test` rows (former pattern — restore verbatim).
- Hermetic suites never touch DB/network; DB suites labeled and skipped without `DATABASE_URL`.
- CI gate: `eslint && tsc --noEmit && npm run check:* && npm test` on every PR.
- Every security fix ships with a test that fails without the fix (the V1 lesson).

## 5. Coverage targets by Phase 7

| Area | Target |
|---|---|
| Auth/scoping (lib/auth, lib/queries scoped reads) | all suites restored + passing |
| Booking/slots | branch coverage on `available-slots.ts` |
| Billing/ledger | payment-method matrix incl. vendor + refund path |
| Dispatch | lifecycle incl. expiry + tier logic |
| Actions | guard-first pattern asserted by `check:actions` (100% of actions) |

## 6. Documentation truth-fix

Update README's Testing section to describe the restored suite honestly; remove claims until green (Phase 1 acceptance).
