# Mobile API Triage — Skoracare PMS

**Date:** 2026-12-07 · **Input:** `C:\skora-mobile` (Expo/RN app) × the generated 190-route inventory (`doc/audit/API_INVENTORY.md`). Method: extract every API path from the app's single API seam (`src/api.ts` + screens, including multi-line template literals), normalize dynamic segments to `X`, match against backend routes as exact/prefix/template. **No route was removed — this is a decision document.**

## 1. Headline

| | |
|---|---|
| Backend routes | 187 (3 added since the inventory was generated) |
| **Referenced by the RN app** | **79** |
| Mobile routes **not** referenced | **57** |
| Non-mobile routes not referenced | 51 — expected: they serve the **web** panels, public pages, cron and webhooks, not the phone |

The app's client is well-disciplined: one API seam, cookie-session, Invariant-B headers (`X-Client-Platform` + `X-Device-ID`) on every request — the strict-mode contract is already implemented client-side.

## 2. The 57 unreferenced mobile routes, classified

### A. Whole `mobile/admin/**` namespace — 23 routes, ZERO app calls
The RN app ships only `(patient)`, `doctor` and `sos` screen trees. There is no owner/admin mobile surface. These 23 routes mirror the `/admin` panel 1:1 (appointments, billing, staff, assets, pharmacy, vendors, reconciliation…).
**Verdict: FREEZE.** They are thin adapters over shared `lib/*` (no duplicated logic), so keeping them costs little — but they are unshipped surface. Decision needed (D9): build the owner mobile experience on them, or delete the namespace.

### B. Whole `mobile/super/**` namespace — 10 routes, ZERO app calls
Same story for the platform-admin tier.
**Verdict: FREEZE** (same decision D9).

### C. `mobile/emergency/requests/**` — 11 routes, ZERO app calls ⚠ genuine duplication
The app drives the **entire SOS lifecycle** through `mobile/doctor/sos/*` (feed, accept, arrived, call, complete, decline, emr, verify-otp, status, location) and `mobile/patient/sos/*` (trigger, status, call, location, pricing). The `mobile/emergency/requests/**` family is a **second, parallel lifecycle API** that nothing calls. Both share `lib/dispatch` — only the adapters differ.
**Verdict: DEPRECATE-CANDIDATE (the one real dedup win).** Requires owner approval before removal (D10); they are additive-only today and cost maintenance/audit surface.

### D. Scattered unreferenced routes — 13

| Route | Reading |
|---|---|
| `mobile/doctor/chat` (room list) | App opens chats directly by patientId (`chat/patient/X`); the list endpoint is unused. Keep for a chat-index screen, or fold into `home`. |
| `mobile/doctor/clock` | Unused — attendance/clock feature not shipped in app. |
| `mobile/doctor/online-consultations` | Unused — online consults are web-only today. |
| `mobile/doctor/shop` | Unused — mirrors the web Shop module (D7: hidden). Should follow D7's outcome. |
| `mobile/doctor/signature`, `doctor/staff`, `doctor/templates` | Feature-parity stubs not shipped in app. |
| `mobile/doctors/[id]/reviews` | Public reviews feed — keep (marketing data; web-adjacent). |
| `mobile/patient/clinics`, `patient/vitals`, `patient/follow-ups`, `patient/queue/[id]`, `patient/consultations/[id]/review` | **Backlog-adopt**: backend exists, app screens missing — these are the patient-app feature gaps, not dead code. |
| `mobile/prescriptions/[consultationId]/token` | PDF token path unused by app. |

## 3. Recommendations

| # | Decision | Recommendation |
|---|---|---|
| D9 | admin + super mobile namespaces (33 routes) | Freeze now; build-or-delete is a product call. Never count them as "mobile coverage". |
| D10 | `mobile/emergency/requests/**` (11 routes) | Deprecate (remove after one release with a deprecation header) — the app's SOS path is the single lifecycle. |
| D11 | patient gaps (5 routes) | Roadmap the app screens that consume them — the backend is ready. |
| — | Client discipline | Keep the single-seam `api.ts` pattern; it is what makes this triage possible. |

## 4. Cross-checks done

- Template-literal + multi-line extraction (e.g. `available-slots` with query interpolation) — earlier raw greps under-counted; final pass caught `doctor/income-expense`, `patient/available-slots`.
- Dynamic-role calls (`/api/mobile/${role}/notifications`) matched via template normalization.
- Prefix matching covers all `sos/[id]/*` lifecycle routes via the feed/base prefixes.
