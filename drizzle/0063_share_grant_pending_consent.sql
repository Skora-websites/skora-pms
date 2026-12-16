-- 0063: share grants gain the PENDING_CONSENT state (change
-- implement-complete-rbac-and-tenant-isolation, task 3.2).
--
-- A share request created by a treating doctor is INERT until the patient
-- consents: `hasActiveShareGrant` matches status 'active' only, so a
-- pending_consent row authorizes nothing — it is a request awaiting the
-- patient's decision (the consent artifact itself lives in the consent_ref
-- / audit trail). Declined requests are recorded as 'revoked'.
--
-- Re-runnable guarded ALTER (the same INFORMATION_SCHEMA pattern as 0062).
--> statement-breakpoint
SET @has_pending := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'record_share_grants'
    AND COLUMN_NAME = 'status'
    AND COLUMN_TYPE LIKE '%pending_consent%'
);
--> statement-breakpoint
SET @ddl := IF(@has_pending = 0,
  'ALTER TABLE record_share_grants MODIFY COLUMN status ENUM(''active'',''expired'',''revoked'',''pending_consent'') NOT NULL DEFAULT ''active''',
  'SELECT ''record_share_grants.status already has pending_consent'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
