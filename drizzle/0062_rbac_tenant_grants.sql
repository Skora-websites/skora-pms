-- 0062: RBAC + tenant isolation grants (change
-- implement-complete-rbac-and-tenant-isolation, design D5).
--
-- caregiver_grants: one row per (guardian user, patient) authorization — the
-- patient (or guardian-of-record flow) grants a caregiver account scoped,
-- REVOCABLE read access to designated record categories (design D5). Write
-- access is never granted. Categories are the grant's scope: the JSON array
-- names the record families readable under it (appointments, prescriptions,
-- reports, bills — the proposal's starting set; see design Open Questions).
--
-- record_share_grants: one row per authorized cross-clinic share — a
-- treating clinician reads a patient's designated categories at ANOTHER
-- clinic, valid only with the patient's recorded consent or under the
-- narrowly-scoped emergency exception (basis), and always time-boxed. Every
-- accepted cross-boundary read under either grant writes an audit row
-- (task 3.3) — the grants are the capability; the audit trail is the evidence.
--
-- Both tables are append-friendly: revocation = status update, nothing is
-- deleted, so the authorization history stays queryable (MySQL is
-- authoritative — design D5; no Redis grant state).
--
-- Everything is ADDITIVE and re-runnable (INFORMATION_SCHEMA-guarded CREATE
-- TABLE IF NOT EXISTS via the prepare pattern used by 0061). users.id is
-- SIGNED BIGINT — every FK column is BIGINT, not UNSIGNED (0061 lesson).
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'caregiver_grants') = 0,
  'CREATE TABLE caregiver_grants (
     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
     guardian_user_id BIGINT NOT NULL,
     patient_user_id BIGINT NOT NULL,
     categories JSON NOT NULL,
     status ENUM(''active'',''revoked'') NOT NULL DEFAULT ''active'',
     granted_by_user_id BIGINT NULL,
     granted_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     revoked_at DATETIME(3) NULL,
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
     PRIMARY KEY (id),
     UNIQUE KEY caregiver_grants_pair_unique (guardian_user_id, patient_user_id),
     KEY caregiver_grants_patient_idx (patient_user_id),
     KEY caregiver_grants_status_idx (status),
     CONSTRAINT caregiver_grants_guardian_foreign FOREIGN KEY (guardian_user_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT caregiver_grants_patient_foreign FOREIGN KEY (patient_user_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT caregiver_grants_granted_by_foreign FOREIGN KEY (granted_by_user_id) REFERENCES users(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci',
  'SELECT ''caregiver_grants already exists'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @ddl := IF(
  (SELECT COUNT(*) FROM INFORMATION_SCHEMA.TABLES
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'record_share_grants') = 0,
  'CREATE TABLE record_share_grants (
     id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
     origin_doctor_id BIGINT NOT NULL,
     origin_clinic_id BIGINT UNSIGNED NULL,
     receiving_doctor_id BIGINT NOT NULL,
     patient_user_id BIGINT NOT NULL,
     categories JSON NOT NULL,
     consent_ref VARCHAR(255) NULL,
     basis ENUM(''consent'',''emergency'') NOT NULL DEFAULT ''consent'',
     status ENUM(''active'',''expired'',''revoked'') NOT NULL DEFAULT ''active'',
     valid_from DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     valid_until DATETIME(3) NOT NULL,
     created_by_user_id BIGINT NULL,
     created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
     updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
     PRIMARY KEY (id),
     KEY record_share_grants_receiving_idx (receiving_doctor_id, patient_user_id),
     KEY record_share_grants_patient_idx (patient_user_id),
     KEY record_share_grants_status_idx (status, valid_until),
     CONSTRAINT record_share_grants_origin_doctor_foreign FOREIGN KEY (origin_doctor_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT record_share_grants_receiving_doctor_foreign FOREIGN KEY (receiving_doctor_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT record_share_grants_patient_foreign FOREIGN KEY (patient_user_id) REFERENCES users(id) ON DELETE CASCADE,
     CONSTRAINT record_share_grants_created_by_foreign FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL
   ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_uca1400_ai_ci',
  'SELECT ''record_share_grants already exists'' AS note');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
