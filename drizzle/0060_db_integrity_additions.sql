-- 0060: db-integrity additions (specs/db-integrity; change design D9).
--
-- Conflict queries were run against the seeded database before this file was
-- written (change task 6.1) and every one came back CLEAN — zero orphaned
-- rows, zero duplicate candidates:
--
--   appointments.doctor_id → users      : 0 orphans
--   appointments.patient_id → users     : 0 orphans (column nullable)
--   billings.patient_id → users         : 0 orphans
--   billings.doctor_id → users          : 0 orphans
--   billings.appointment_id → appointments : 0 orphans (column nullable)
--   ledger_transactions.billing_id → billings : 0 orphans
--   sos_cases.sos_request_id / doctor / patient / billing : 0 orphans
--   consultation_{symptoms,examinations,diagnoses,lab_tests,medications,
--     prescription_uploads}.consultation_id → consultations : 0 orphans
--
-- The audit's other candidate edges already exist in the schema and were
-- verified live (INFORMATION_SCHEMA): appointments→users FKs (both),
-- billings→billing_types/doctor/patient FKs, ledger_transactions→billings,
-- sos_cases FKs, all six consultation-child FKs, sos_offers'
-- (sos_request_id, doctor_id) UNIQUE + FKs, appointments (doctor_id, date,
-- time) index, sos_requests status + (latitude, longitude) indexes,
-- audit_logs user_id/created_at/action indexes, messages chat_room FK +
-- timestamp index, billings.bill_number UNIQUE.
--
-- There is NO "one active duty row per doctor" table — duty is three boolean
-- columns on `users` — so that uniqueness candidate is moot (recorded here so
-- the inventory is honest). Spatial POINT columns are deliberately NOT
-- introduced: discovery is Redis-GEO + bbox over the existing decimal
-- coordinates (substrate decision D6/audit), so a POINT column would be
-- schema redesign without a consumer.
--
-- Everything below is ADDITIVE DDL, re-runnable, guarded by
-- INFORMATION_SCHEMA — no data is read, modified or deleted.
--
-- Collation correction (caught by check-db-schema): 0059 as first written
-- used utf8mb4_unicode_ci while the schema's 80+ tables are uniform on
-- utf8mb4_uca1400_ai_ci (the same drift 0052 fixed for `packages`). The
-- conversion rebuilds only this new table's columns and indexes.
--> statement-breakpoint
SET @idem_collation := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'idempotency_keys'
    AND TABLE_COLLATION <> 'utf8mb4_uca1400_ai_ci'
);
--> statement-breakpoint
SET @ddl := IF(@idem_collation > 0,
  'ALTER TABLE idempotency_keys CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci',
  'SELECT ''idempotency_keys collation already standard'' AS note'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @has_bill_appt_fk := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS
  WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'billings'
    AND CONSTRAINT_NAME = 'billings_appointment_foreign' AND CONSTRAINT_TYPE = 'FOREIGN KEY'
);
--> statement-breakpoint
SET @ddl := IF(@has_bill_appt_fk = 0,
  'ALTER TABLE billings ADD CONSTRAINT billings_appointment_foreign FOREIGN KEY (appointment_id) REFERENCES appointments(id) ON DELETE SET NULL',
  'SELECT ''billings.appointment_id FK already exists'' AS note'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @has_msg_room_ts_idx := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'messages'
    AND INDEX_NAME = 'messages_chat_room_timestamp_idx'
);
--> statement-breakpoint
SET @ddl := IF(@has_msg_room_ts_idx = 0,
  'CREATE INDEX messages_chat_room_timestamp_idx ON messages (chat_room_id, timestamp)',
  'SELECT ''messages (chat_room_id, timestamp) index already exists'' AS note'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @has_sos_bbox_idx := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'sos_requests'
    AND INDEX_NAME = 'sos_requests_status_lat_lng_idx'
);
--> statement-breakpoint
SET @ddl := IF(@has_sos_bbox_idx = 0,
  'CREATE INDEX sos_requests_status_lat_lng_idx ON sos_requests (status, latitude, longitude)',
  'SELECT ''sos_requests (status, latitude, longitude) index already exists'' AS note'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @has_audit_user_ts_idx := (
  SELECT COUNT(*) FROM INFORMATION_SCHEMA.STATISTICS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audit_logs'
    AND INDEX_NAME = 'audit_logs_user_created_idx'
);
--> statement-breakpoint
SET @ddl := IF(@has_audit_user_ts_idx = 0,
  'CREATE INDEX audit_logs_user_created_idx ON audit_logs (user_id, created_at)',
  'SELECT ''audit_logs (user_id, created_at) index already exists'' AS note'
);
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
