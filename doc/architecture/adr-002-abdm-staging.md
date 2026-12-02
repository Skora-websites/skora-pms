# ADR 002 — ABDM/ABHA staging: adopt the spike's phased plan; callbacks via a durable outbox, not a broker

**Status:** Accepted · **Date:** 2026-12-02 · **Deciders:** SkoraSoft engineering
**Builds on:** `doc/abdm-interop-spike.md` (verdict: PROCEED STAGED) · ADR 001 (runtime stack)

---

## Context

The MedSwift spec requires ABHA ID validation at patient registration. The spike
(`doc/abdm-interop-spike.md`, 2026-11-10) established that this is milestone **M1** of three,
that **M1 alone cannot reach ABDM production** (sandbox exit needs any two milestones), and
that the real prerequisite is a decision the spike explicitly gated on:

> "Prerequisite gate before Phase 1 code: decide the callback infrastructure story
> (durable queue vs acceptable in-instance risk) — pull the R6 Redis decision forward.
> Skipped milestones are recoverable; a lost consent notification is not resent."

Every ABDM sandbox call returns `202 Accepted` and answers later on a registered **bridge
URL**. The integration is therefore callback-shaped end to end: lost callback = lost record or
lost consent notification, and consent notifications are legally loaded under DPDP.

## Decision

1. **Adopt the spike's staging** — Phase 0 (registry data entry, no code) → Phase 1 (M1+M2,
   the exit set) → Phase 2 (M3/HIU, deferred until demand). ABHA-only validation as a
   standalone feature is **rejected**: it cannot ship to production alone and would build
   throwaway plumbing.

2. **Resolve the callback gate: a durable database outbox, not a message broker.**
   Concretely, when Phase 1 starts, ABDM callbacks land on a Next.js route that:
   - persists the raw callback **first** (append-only `abdm_callback_inbox` row, status
     `RECEIVED`), returns `200` to the gateway immediately — the sandbox's redelivery window
     then covers process death;
   - a worker loop (the existing cron sweep pattern, `app/api/cron/*`) re-drives
     `RECEIVED → PROCESSED` with per-row attempt counts and a poison state;
   - outbound link/push requests get the mirror image: an `abdm_request_outbox` row written in
     the same transaction as the business change, drained by the same loop.
   This is the same conditional-UPDATE + sweep discipline the SOS dispatch already runs on
   (ADR 001 §4), applied to a table instead of a broker. It survives the documented
   single-instance deployment and adds no infrastructure.
   *Reversal trigger:* callback volume or latency SLAs outgrow a minute-cron (roughly >~5k
   pending rows sustained) — move the drain loop to BullMQ; the outbox tables and their
   semantics do not change.

3. **Phase 0 schema prep is now in place** (migration `0037_abdm_registry_ids.sql`):
   `doctor_clinics.hfr_id` (Health Facility Registry) and `users.hpr_id` (Healthcare
   Professional Registry, on the doctor's user row beside `registration_number`). Nullable
   VARCHARs — no behaviour change; owner data entry can start and Phase 1 code has somewhere
   to read from.

4. **Explicit non-goals until Phase 1 is green-lit by the business:** no sandbox account
   automation, no FHIR mapper scaffolding, no consent UI. The spike's cost estimate (8–12
   weeks for M1+M2) is the gate for scheduling that work, and it needs an SMS sender decision
   first (the spike's point 5 — we have none today).

## Consequences

- The audit's "ABHA validation missing" finding is closed as **descoped-by-decision** for the
  current phase, with the promotion path recorded — not silently dropped.
- DPDP alignment pressure (Consent Manager Nov 2026, full compliance May 2027) maps to Phase 1
  scheduling, not to unbudgeted work now.
- New work in this area must reference this ADR; in particular, nobody should "quickly add
  ABHA verification" as a feature without taking on the M2 linking obligations that make it
  production-legal.

## References

- `doc/abdm-interop-spike.md` — research + milestone fit + cost validation
- `doc/architecture/adr-001-runtime-stack.md` — the no-broker stance this decision extends
- `drizzle/0037_abdm_registry_ids.sql` — the Phase 0 schema prep
