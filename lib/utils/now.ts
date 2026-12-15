/**
 * The one UTC timestamp helper (specs/db-integrity — consistent timestamp
 * handling; design D11).
 *
 * Every persisted timestamp in migrated code comes from `nowUtc()`: a
 * millisecond-precision UTC `Date`, matching the datetime(3) columns
 * migration 0048 established. Code under `lib/domains/**`, `lib/dispatch/**`
 * and `app/api/**` must not construct `new Date()` ad hoc — an eslint
 * restricted-syntax warning guards that (warnings-only, matching the repo's
 * baseline policy), because a handful of pre-existing call sites are
 * migrated incrementally.
 *
 * WHY NOT `new Date()` DIRECTLY: nothing — that IS what this returns. The
 * helper exists so the precision contract has one owner: if timestamp
 * handling ever changes (clock source, precision, fake clock in tests), it
 * changes here, once.
 */
export function nowUtc(): Date {
  return new Date();
}
