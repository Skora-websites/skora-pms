# MedSwift Release Checklist & Runbook

**Status:** Living document · **Created:** 2026-12-02
**Companion to:** `doc/audit/MEDSWIFT_SPEC_AUDIT.md` (the audit this closes out) ·
`doc/architecture/adr-001-runtime-stack.md` · `doc/architecture/adr-002-abdm-staging.md`

Everything the audit remediation left credential-gated or release-gated, in one place.
Each section is a checklist with an owner and the exact verification step — when the
credential arrives, work down the section and tick it. Nothing here requires new code
unless marked.

---

## 1. Environment matrix (what must exist where)

| Variable | Web app | Mobile build | Notes |
|---|---|---|---|
| `DATABASE_URL` (MySQL) | ✅ required | n/a | Server-side only |
| `REDIS_URL` | optional | n/a | Required for multi-instance fan-out + shared rate limits |
| `AUTH_SECRET` | ✅ required | n/a | Session JWT signing — rotate on compromise only |
| `SOS_REQUIRE_NATIVE_PLATFORM` | `0` → **`1` at flip (§3)** | n/a | The Invariant B hard switch |
| `EXOTEL_ACCOUNT_SID` / `EXOTEL_API_KEY` / `EXOTEL_API_TOKEN` / `EXOTEL_CALLER_ID` | ✅ at §2 | n/a | Masked calling activates with zero code change |
| `EXPO_PUSH_ACCESS_TOKEN` | recommended | n/a | Required once EAS push security is enabled |
| `NEXT_PUBLIC_APP_DOWNLOAD_URL` / `_LABEL` | ✅ | n/a | The web app-only notice links here |
| `apiBaseUrl` (`app.json → extra`) | n/a | ✅ per-profile | https origin in production; LAN IP for dev |
| Razorpay key id/secret | ✅ existing | n/a | Route account is §4 |

Secrets never go into the repo or the mobile bundle. `NEXT_PUBLIC_*` and `extra.*` are
public by definition — nothing secret may live there.

---

## 2. Masked calling activation (Exotel)

Owner: ops/engineering with the Exotel account. **No code changes required.**

- [ ] Exotel account with a rented virtual number (the `EXOTEL_CALLER_ID`)
- [ ] Set the four `EXOTEL_*` env vars on the server; restart
- [ ] Verify: `curl` the patient tracker route → `maskedCallAvailable: true`
- [ ] Verify: `POST /api/mobile/patient/sos/{id}/call` on a live accepted case → requester's
      phone rings, then the bridge dials the other party; both see the virtual number
- [ ] Verify: neither party's real number appears in the app UI, tracker payloads, or the
      `sos_masked_call` audit metadata (masked to last 4)
- [ ] Rate cap sanity: 6th call on one case → "Too many calls on this case"

## 3. Invariant B strict-mode flip (the mobile-only hard switch)

Owner: engineering. **Prerequisite: both native shells send the attestation headers.**

This app (`mobile/`) sends them automatically (`src/api.ts` attaches
`X-Client-Platform` + `X-Device-ID` on every request; SecureStore-provisioned id).

- [ ] Confirm the deployed shell build sends both headers (proxy/edge log check on any
      SOS request — both headers present, `X-Device-ID` stable across requests)
- [ ] Flip `SOS_REQUIRE_NATIVE_PLATFORM=1` in the server env; restart
- [ ] Verify positive: SOS trigger from the native app succeeds; row records
      `source_platform` + `source_device_id`
- [ ] Verify negative: SOS trigger via web browser → rejected with the mobile-app-only
      message (this is the invariant the spec calls zero-tolerance)
- [ ] Verify negative: `curl` with a valid patient session but no headers → rejected
- [ ] Rollback plan: set the flag back to `0` (instant, no deploy)

## 4. Razorpay Route settlement (ledger → cash movement)

Owner: finance-ops + engineering. The **ledger already records the split** at every paid
path; Route adds the actual money movement.

- [ ] Razorpay Route enabled on the account; linked accounts created (owner + doctors)
- [ ] `razorpay_transfer_id` column already exists on `ledger_transactions` (0032) — write
      the transfer id back on settlement success
- [ ] Reversal mapping: a refunded bill's ledger row is marked REVERSED
      (`reverseLedgerForBill` is ready; wire it when a refund path ships)
- [ ] Reconcile: sum(doctor_payout) + sum(owner_commission) = sum(net_amount) daily

## 5. Mobile release (EAS)

Owner: mobile engineering.

- [ ] `eas build:configure` — profiles: development / preview / production
- [ ] Android: AAB, `ACCESS_BACKGROUND_LOCATION` justification text prepared for Play review
      (foreground-service location disclosure is a Play policy sensitivity)
- [ ] iOS: critical-alert entitlement **requires Apple's special approval** — apply early;
      until granted, emergency pushes deliver as normal high-priority notifications
- [ ] `app.json → extra.apiBaseUrl` per profile (production https origin)
- [ ] Push credentials: `eas credentials` (APNs key / FCM service account) — the server's
      Expo push path (`lib/push/native.ts`) needs the EAS-hosted credentials to be live
- [ ] Test the full loop on a real device before store submission: trigger → offer
      full-screen intent on a **locked** phone → 20s accept → GPS streaming → OTP → EMR →
      completion → ledger row

## 6. Pre-launch verification (run every release)

- [ ] `npm run build` (web) — must compile
- [ ] `cd mobile && npx tsc --noEmit && npx expo export --platform android` — must bundle
- [ ] Repo self-checks: `check-db-schema`, `check-permissions`, `check-storage-guard`,
      `check-shell-links` — all green
- [ ] Migrations applied: `npx tsx scripts/migrate.ts --status` shows none pending
- [ ] SOS lifecycle smoke against a staging server:
      `npx tsx scripts/smoke-sos-lifecycle.mts` — 10/10
- [ ] Invariant spot-checks: doctor session cannot create/reschedule/cancel an appointment
      (action + permission layers); browser SOS trigger rejected when strict mode is on
- [ ] Audit trail spot-check: `sos_triggered` rows carry `sourcePlatform` +
      `sourceDeviceId`; EMR writes audited as `consultation_saved`

## 7. Known deferred items (decided, not forgotten)

| Item | Where decided | Trigger to revisit |
|---|---|---|
| PostGIS / Socket.io / BullMQ stack letter | ADR 001 | >~1k concurrent on-duty doctors → Redis Geo mirror |
| Fixed 20/40/60s cascade timing | ADR 001 | A payer/regulatory contract demands literal timings |
| ABDM M1+M2 implementation | ADR 002 | Business green-lights the 8–12 wk estimate + SMS sender decision |
| M3/HIU (external records) | ADR 002 §Phase 2 | Patient-driven demand |
| Per-minute SOS fare component | `lib/config.ts` (documented) | Trip-duration tracking ships |
| Split payments (two methods/one bill) | Audit S10 | A receptionist workflow actually needs it |
| Offline EMR queue | shipped | — |
