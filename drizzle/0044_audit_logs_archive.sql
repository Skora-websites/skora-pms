-- 0044 — Audit-log retention support (reevaluation Phase 3, DB-7).
--
-- `audit_logs` is append-only and previously unbounded. This migration adds
-- the ARCHIVE table the retention job writes rotated rows into, so the
-- online table stays small and indexed while history is preserved (never
-- destroyed — the archive is the retention target, not a deletion).
--
-- The pruning job itself (scripts + cron hook) lands with the retention
-- policy rollout; this migration only guarantees the schema exists so the
-- job can ship independently. Idempotent: CREATE TABLE IF NOT EXISTS.
-- Schema mirrors audit_logs (user_id, action, ip_address, metadata JSON,
-- created_at) plus an archived_at stamp.

CREATE TABLE IF NOT EXISTS `audit_logs_archive` (
  `id` BIGINT NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT NULL,
  `action` VARCHAR(100) NOT NULL,
  `ip_address` VARCHAR(45) NULL,
  `metadata` JSON NULL,
  `created_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `archived_at` TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `audit_logs_archive_created_at_index` (`created_at`),
  KEY `audit_logs_archive_action_index` (`action`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci
  COMMENT='Cold storage for audit_logs rows rotated out by the retention job. Rows are copied here before removal from the online table — history is never destroyed.';
