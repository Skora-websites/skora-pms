-- ============================================================
-- PROD RECONCILIATION (one-time, read-then-write)
--
-- History: migrations 0030-0038 were applied to production MANUALLY
-- (fix-prod-schema.sql pasted into phpMyAdmin), so the `migration_log`
-- table never recorded them. Now that 0030-0044 are tracked in git,
-- the aaPanel `npm run db:migrate` would re-apply 0030 and abort on
-- "duplicate column" — which would also block 0039-0044 (the tracked
-- migrations production has NEVER received).
--
-- RUN ORDER on the production DB (phpMyAdmin SQL tab):
--   1. Run the VERIFICATION query below. Every count must be 1.
--      If any is 0, that migration was NOT applied — do NOT log it;
--      instead let `npm run db:migrate` apply it normally.
--   2. If all verified, run the INSERT to mark 0030-0038 as applied.
--   3. Deploy via aaPanel (its `npm run db:migrate` will then apply
--      0039-0044 for the first time).
--
-- ============================================================

-- ── 1. VERIFICATION: each query must return 1 ──────────────────────────
SELECT (COUNT(*) = 1) AS ok_0030_booked_by_role FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'appointments' AND COLUMN_NAME = 'booked_by_role';
SELECT (COUNT(*) = 1) AS ok_0031_device_id FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sos_offers' AND COLUMN_NAME = 'source_device_id';
SELECT (COUNT(*) = 1) AS ok_0032_ledger FROM INFORMATION_SCHEMA.TABLES
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'ledger_transactions';
SELECT (COUNT(*) = 1) AS ok_0033_gst FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'billings' AND COLUMN_NAME = 'seller_gstin';
SELECT (COUNT(*) = 1) AS ok_0034_sos_settings FROM INFORMATION_SCHEMA.TABLES
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sos_settings';
SELECT (COUNT(*) = 1) AS ok_0037_hpr FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'hpr_id';
SELECT (COUNT(*) = 1) AS ok_0038_emr FROM INFORMATION_SCHEMA.COLUMNS
 WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sos_cases' AND COLUMN_NAME = 'emr_data';

-- ── 2. MARK AS APPLIED (run only if every check above returned 1) ──────
INSERT IGNORE INTO `migration_log` (`filename`) VALUES
  ('0030_invariant_columns.sql'),
  ('0031_sos_device_id.sql'),
  ('0032_ledger_transactions.sql'),
  ('0033_gst_invoice_fields.sql'),
  ('0034_sos_settings.sql'),
  ('0035_masked_calls.sql'),
  ('0036_normalize_new_table_collations.sql'),
  ('0037_abdm_registry_ids.sql'),
  ('0038_sos_emr.sql');
