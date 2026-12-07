-- 0041: "Is also a Doctor" flag for Business Owner accounts.
--
-- Owner-registration audit §3.2: the Business Owner registration form gains an
-- "Is also a Doctor" option. The flag is stored on users.is_also_doctor so it
-- is queryable everywhere (doctor dropdowns, rosters, super-admin list badge)
-- instead of being inferred from role attachments.
--
-- createBusinessOwner (app/super-admin/businesses/actions.ts) attaches the
-- system Doctor role + clinical-core permissions when the flag is set.
-- Default false — every existing account keeps its current behavior.
-- Applied once by scripts/migrate.ts (recorded in migration_log).

ALTER TABLE users ADD COLUMN is_also_doctor TINYINT(1) NULL DEFAULT 0 AFTER status;
