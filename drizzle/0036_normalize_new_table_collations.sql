-- 0036: Normalize post-0029 tables onto utf8mb4_uca1400_ai_ci.
--
-- Migration 0029 unified every table onto utf8mb4_uca1400_ai_ci, but tables
-- created AFTER it inherit the database's default collation unless the DDL
-- states it. The audit checker (scripts/check-db-schema.mjs) caught exactly
-- that on ledger_transactions (0032): table + 3 string columns landed on
-- utf8mb4_unicode_ci. sos_settings (0034) has no string columns and
-- ledger's numeric/enum columns are fine, but the table default still
-- diverges — CONVERT TO fixes table default and columns in one statement.
--
-- Re-runnable: CONVERT TO on an already-correct table is a no-op.

ALTER TABLE `ledger_transactions` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
--> statement-breakpoint
ALTER TABLE `sos_settings` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
