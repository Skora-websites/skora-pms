-- 0058: an unrecorded calibration outcome is UNKNOWN, not PASSED.
--
-- asset_maintenance_logs.calibration_passed defaulted to TRUE, so any log
-- row written without an explicit result claimed the medical equipment
-- passed calibration. The API now requires an explicit boolean for
-- calibration logs; the column stops guessing on the database's side too.
--
-- Existing rows keep their recorded values — only the DEFAULT changes.
--
-- Re-runnable: guarded by INFORMATION_SCHEMA.
--> statement-breakpoint
SET @cal_default := (
  SELECT COLUMN_DEFAULT FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'asset_maintenance_logs'
    AND COLUMN_NAME = 'calibration_passed'
);
--> statement-breakpoint
SET @ddl := IF(@cal_default IS NOT NULL AND @cal_default <> 'NULL',
  'ALTER TABLE asset_maintenance_logs MODIFY COLUMN calibration_passed BOOLEAN NULL DEFAULT NULL',
  'SELECT 1');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
