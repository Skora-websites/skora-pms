-- 0059: idempotency_keys — replay protection for sensitive writes
-- (specs/api-platform idempotency; change design D7).
--
-- Sensitive operations (SOS trigger, appointment booking, billing create,
-- package order) become safe to retry: a client sends an `Idempotency-Key`
-- header; the kernel helper stores the first response under
-- UNIQUE(actor_id, endpoint, idempotency_key) and replays it verbatim on
-- retry. A repeated key with a DIFFERENT payload is a 409 conflict, not a
-- silent second write.
--
-- Retention: rows expire after 24h (cron prunes next to the expiry sweep).
--
-- Re-runnable: guarded by INFORMATION_SCHEMA.
--> statement-breakpoint
SET @idempotency_table := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idempotency_keys'
);
--> statement-breakpoint
SET @ddl := IF(@idempotency_table = 0,
  'CREATE TABLE idempotency_keys (
     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
     actor_id BIGINT UNSIGNED NOT NULL,
     endpoint VARCHAR(191) NOT NULL,
     idempotency_key VARCHAR(191) NOT NULL,
     request_hash CHAR(64) NOT NULL,
     status SMALLINT UNSIGNED NOT NULL,
     response_code VARCHAR(64) NULL,
     response_body JSON NULL,
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     expires_at DATETIME(3) NOT NULL,
     PRIMARY KEY (id),
     UNIQUE KEY idempotency_keys_actor_endpoint_key_unique (actor_id, endpoint, idempotency_key),
     KEY idempotency_keys_expires_at_idx (expires_at)
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci',
  'SELECT ''idempotency_keys already exists'' AS note'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
