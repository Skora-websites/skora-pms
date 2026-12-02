# MedSwift Mobile (Expo / React Native)

The native patient & doctor app for the SkoraCare MedSwift platform — 12 screens
ported from the Stitch design specs (`stitch_medswift_emergency_healthcare_app/`),
wired to the backend's `/api/mobile/**` namespace.

## Screens (matching the Stitch specs 1:1)

| # | Stitch design | Route |
|---|---|---|
| 1 | Patient Home & One-Tap SOS Dashboard | `app/(patient)/index.tsx` |
| 2 | Clinic Appointment Booking | `app/(patient)/book.tsx` |
| 3 | SOS Emergency Confirmation | `app/sos/confirm.tsx` |
| 4 | Live SOS Doctor Tracking | `app/sos/tracking.tsx` |
| 5 | Personal Health Vault | `app/(patient)/vault.tsx` |
| 6 | Doctor Home & SOS Duty Toggle | `app/doctor/index.tsx` |
| 7 | Incoming SOS Dispatch Alert | `app/doctor/alert.tsx` |
| 8 | Active SOS Navigation & OTP | `app/doctor/navigation.tsx` |
| 9 | Emergency EMR & e-Rx Closure | `app/doctor/emr.tsx` |
| 10 | Doctor Earnings & Split Ledger | `app/doctor/earnings.tsx` |
| — | Doctor Profile & Credentials | `app/doctor/profile.tsx` |
| — | Patient Profile & Emergency Contacts | `app/(patient)/profile.tsx` |

## Stack

Expo SDK 58 · React Native 0.88 · React 19.2 · New Architecture enabled ·
expo-router · expo-location · react-native-maps · @notifee/react-native (add when
wiring full-screen intents) · expo-secure-store (device attestation id).

## Run

```bash
cd mobile
npm install            # then: npx expo install to align native versions
npx expo start         # dev server; press a (Android) / i (iOS)
```

Point the app at your backend with `app.json → extra.apiBaseUrl`
(default `http://10.0.2.2:3000` for the Android emulator; use your LAN IP for a
device, and an https origin in production).

## Backend contract (what this app calls)

| Endpoint | Used by |
|---|---|
| `POST /api/mobile/patient/sos/trigger` | Screen 3 — delegates to the same server action the web uses (Invariant B guards included) |
| `GET /api/mobile/patient/sos/status/{id}` | Screens 4/8 — live tracker (phone is masked server-side) |
| `POST /api/mobile/patient/sos/{id}/location` | Patient pickup-point correction |
| `POST /api/mobile/patient/sos/{id}/call` | Screen 4 — masked voice bridge (503 until Exotel env is set) |
| `GET /api/mobile/doctor/sos/feed` | Screen 6 — offers + active case |
| `POST /api/mobile/doctor/sos/{id}/accept` `/decline` `/arrived` `/verify-otp` `/complete` | Screens 7–9 |
| `POST /api/mobile/doctor/sos/{id}/call` | Screens 8 — masked bridge, doctor side |

## Invariant B (mobile-only SOS) — what the app must send

Every request from `src/api.ts` carries:

- `X-Client-Platform: ios | android`
- `X-Device-ID: rn-<uuid>` (persisted in SecureStore, provisioned at launch)

Once both shells send these on every SOS request, flip the server's
`SOS_REQUIRE_NATIVE_PLATFORM=1` to make the mobile-only boundary a hard API rule.

## Not yet wired (deliberate)

- **iOS critical-alert entitlement file** — the entitlement is requested at the OS
  permission layer; Apple requires a special entitlement approval for production
  (`.entitlements` + App Store note) — a release-engineering step, not code.

- **Offline queue** for emergency notes (spec Flow 6.3).
- **iOS critical-alert entitlement file** — the entitlement is requested at the OS
  permission layer; Apple requires a special entitlement approval for production
  (`.entitlements` + App Store note) — a release-engineering step, not code.

## Status (2026-12-02)

- ✅ **Auth shipped**: `app/login.tsx` → `POST /api/mobile/session` (JSON contract, same
  rules as the web login); session cookie captured from Set-Cookie and persisted in
  SecureStore (`src/auth.ts`); `app/index.tsx` restores the session at launch and routes
  by role (doctor → dispatch stack, else patient tabs); sign-out wired on both profiles.
- ✅ **Wake-up push shipped** (`src/push.ts`): Expo push token registration →
  `POST /api/mobile/device-tokens`; the `sos-alerts` channel displays incoming dispatches
  as a **full-screen intent** (Android) with the iOS critical-alert permission requested;
  foreground + background tap handlers route by the server's `data.url`.
- ✅ **Background location task shipped** (`src/location-task.ts`): expo-task-manager task
  streams GPS at the 4-second cadence to the new `POST /api/mobile/doctor/sos/location`
  route (same `updateDoctorLocation` action the web panel drives); started/stopped by the
  duty toggle, scoped to the active case id held in SecureStore — no pings when merely
  online, no stale replays on a dead connection.
- ✅ **Offline EMR queue shipped** (`src/offline-emr.ts`): EMR writes queue durably in
  SecureStore on network failure and flush on connectivity regain + app launch
  (NetInfo); server upserts per case so replay is idempotent; permanent 4xx rejections
  drop with a logged reason. Server side: migration `0038_sos_emr.sql` adds
  `sos_cases.emr_data` JSON + `emr_recorded_at` — this also fixed a gap found during the
  work: the EMR clinical payload was previously **never persisted anywhere**, even online.
- ✅ **Verified**: `tsc --noEmit` clean (app + web); `expo export --platform android`
  bundles the full app; EMR route verified live (save → 200, offline-style replay →
  upsert last-write-wins, ownership guarded in the action). Dependency versions pinned by
  `npx expo install` against SDK 58 (do not hand-edit them).
