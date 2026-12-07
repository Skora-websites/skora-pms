# UI/UX & Information Architecture — Skoracare PMS

## 1. Design system (as-found ✅)

- Tailwind 4 with a small custom token layer: `card`, `btn-primary`, `input`, `label`, `data-table`, `table-shell`, `EmptyState`, `PageHeader`, `StatusBadge`, brand palette (`brand-*`, `accent-*`, `ink`), display font for numerals/avatars.
- Four role shells (`components/dashboard/sidebar.tsx`, `mobile-app-shell.tsx`) with permission-adaptive sections; consistent iconography via lucide.
- `doc/planning/DESIGN.md` is the historical spec — largely honored.

## 2. Information architecture (verified post-Dec-fixes)

```
Patient:  Dashboard · Find a Doctor · Appointments · Prescriptions · Test Reports ·
          My Bills · Records · Emergency · Notifications        (booking lives in Find a Doctor)
Doctor:   Clinical queue → Consultation (Add Prescription primary) · Patients · Billing ·
          Schedule · Follow-ups · Emergency · Reference · Consult-PDF · support/ops…
Admin:    Business (Upcoming Appointments, consult queues) · Money (Patient Billing,
          Income/Expense-legacy) · People (Patients, Staff, Managers, Roles) · Ops…
```

## 3. Strengths

- [C] Navigation is responsibility-based (Dec fixes): no booking dead-ends, single paths for booking/follow-up creation.
- [C] Every panel degrades gracefully: EmptyState with an action everywhere checked.
- [C] Mobile-app shell mirrors the sidebar with short labels.

## 4. Issues & opportunities

| # | Area | Finding | Type | Recommendation |
|---|---|---|---|---|
| UX-1 | Shop module | Present in doctor+admin navs; product value unclear | [R] | D7: hide pending product need |
| UX-2 | Income/Expense pages | Now dual "legacy income (read-only) + expenses" — visually confusing until D3 merge | [C] | Phase 4 merge resolves |
| UX-3 | Patient Telemedicine/Test-Reports entry | Pages exist but shallow vs mobile capability | [R] | Feature-parity decision per module |
| UX-4 | Chat | Room lifecycle and unread affordances inconsistent across tiers | [R] | Phase 5 polish pass |
| UX-5 | Forms | Asterisk/required conventions now consistent in booking + registration; older forms unverified | [R] | Sweep in Phase 5 |
| UX-6 | Tables | Filters/search present on large lists; small lists inconsistent | [R] | Standardize in Phase 5 |
| UX-7 | Loading states | `loading.tsx` per segment exists; fine-grained skeletons vary | [C partial] | Phase 5 |
| UX-8 | Accessibility | Semantic tables/buttons good; ARIA on slot chips added Dec (`aria-pressed`, `aria-disabled`); full audit absent | [R] | Phase 5 a11y pass |
| UX-9 | Responsive | Mobile shell for staff; patient web is responsive; tables on mobile use horizontal scroll | [C] | Acceptable; revisit if m-web grows |
| UX-10 | Error states | Route-level `error.tsx` everywhere; form errors inline | ✅ | Keep |

## 5. User journey friction assessment (post-fix baseline)

| Journey | Steps (actual vs ideal) | Verdict |
|---|---|---|
| Patient books | Find a Doctor → Book → 4 fields → done: 3 screens ≈ ideal 3 | ✅ |
| Doctor records visit | Queue → Consultation → Add Prescription anchor → save: 3 ≈ 3 | ✅ |
| Reception walk-in booking | Registrations/Book → form → done | ✅ |
| Owner approves business | Queue → Approve: 2 ≈ 2 | ✅ |
| Patient pays bill | Bills → Pay → gateway: 3 ≈ 2 | ⚠ minor |
| Staff grants permissions | Staff → user → dialog: 3 ≈ 3 | ✅ |

## 6. Redundancy scan

- Two booking forms (patient vs staff) share logic paths but not components — acceptable; different rules (invariant A).
- Follow-up create surfaces: admin + doctor(owner)/reception — intentional per role.
- No duplicated "Book appointment" entries remain in patient surfaces [C verified].

## 7. Proposed (not implemented) UI changes

All Phase 5, pending approval: D3 merge UI, D5/D7 nav pruning, a11y + form sweep, chat polish, patient deep-links for records sharing. No rebrand/rewrites proposed.
