-- 0061: session lifecycle + device trust (change
-- implement-secure-authentication-and-device-trust, design D1/D4).
--
-- sessions gains the server-authoritative lifetime + device-binding columns:
--   issued_at, absolute_expires_at  — the DB, not the JWT, decides expiry
--     (design D1); backfilled from last_activity + the configured maximum age
--     default (30 days = 2592000 s; a deployment with a custom SESSION_MAX_AGE
--     that needs a different historical bound can UPDATE after applying).
--   device_id, platform             — the binding recorded when the session
--     was established from a registered device (nullable: web sessions and
--     old app builds carry none).
--
-- device_registrations: one row per (user, device). The client-generated
-- stable device id is the natural key per user; attestation columns record
-- the server-verified trust state (design D5).
--
-- Everything is ADDITIVE and re-runnable (INFORMATION_SCHEMA-guarded); no
-- data is read, modified beyond the backfill, or deleted.
--> statement-breakpoint
SET @has_issued_at := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'issued_at'
);
--> statement-breakpoint
SET @ddl := IF(@has_issued_at = 0, 'ALTER TABLE sessions ADD COLUMN issued_at INT NULL AFTER last_activity', 'SELECT ''sessions.issued_at already exists'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @has_abs_exp := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'absolute_expires_at'
);
--> statement-breakpoint
SET @ddl := IF(@has_abs_exp = 0, 'ALTER TABLE sessions ADD COLUMN absolute_expires_at INT NULL AFTER issued_at', 'SELECT ''sessions.absolute_expires_at already exists'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @has_device_id := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sessions' AND COLUMN_NAME = 'device_id'
);
--> statement-breakpoint
SET @ddl := IF(@has_device_id = 0, 'ALTER TABLE sessions ADD COLUMN device_id VARCHAR(128) NULL AFTER absolute_expires_at, ADD COLUMN platform VARCHAR(16) NULL AFTER device_id', 'SELECT ''sessions device columns already exist'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
-- Backfill: rows issued before this migration were issued when they were
-- last active at the latest (single-active-session logins refresh rows), so
-- issued_at = last_activity is the conservative floor.
SET @backfilled := (
  SELECT COUNT(*) FROM sessions WHERE issued_at IS NULL
);
--> statement-breakpoint
SET @ddl := IF(@backfilled > 0,
  'UPDATE sessions SET issued_at = last_activity, absolute_expires_at = last_activity + 2592000 WHERE issued_at IS NULL',
  'SELECT ''sessions backfill already applied'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @has_device_reg := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'device_registrations'
);
--> statement-breakpoint
SET @ddl := IF(@has_device_reg = 0,
  'CREATE TABLE device_registrations (
     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
     user_id BIGINT NOT NULL,
     device_id VARCHAR(128) NOT NULL,
     platform VARCHAR(16) NOT NULL,
     label VARCHAR(255) NULL,
     attestation_state ENUM(''none'',''play_integrity'',''app_attest'') NOT NULL DEFAULT ''none'',
     attestation_verified_at DATETIME(3) NULL,
     last_seen_at DATETIME(3) NULL,
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     PRIMARY KEY (id),
     UNIQUE KEY device_registrations_user_device_unique (user_id, device_id),
     KEY device_registrations_user_id_idx (user_id),
     CONSTRAINT device_registrations_user_foreign FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci',
  'SELECT ''device_registrations already exists'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
