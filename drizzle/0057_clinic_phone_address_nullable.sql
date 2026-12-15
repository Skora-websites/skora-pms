-- 0057: doctor clinic phone/address become nullable — auto-provisioning must
-- never fabricate a dialable phone or a place that does not exist.
--
-- The old provisioning path (lib/queries/patient.ts getAvailableDoctors)
-- wrote `"+91 98765 43210"` as the clinic phone when the doctor had none and
-- `"SkoraCare Health Center"` as the address — patient-facing fiction: the
-- number can actually be dialled and the place cannot actually be visited.
-- Columns go NULL so the provisioning stores only what is real; every
-- consumer (web schedule pages, find-doctor, book form, mobile clinics route)
-- already renders null as absent.
--
-- Re-runnable: guarded by INFORMATION_SCHEMA. One statement per block — the
-- runner executes statement-by-statement with multi-statements disabled.
--> statement-breakpoint
SET @phone_nullable := (
  SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'doctor_clinics' AND COLUMN_NAME = 'phone'
);
--> statement-breakpoint
SET @ddl := IF(@phone_nullable = 'NO',
  'ALTER TABLE doctor_clinics MODIFY COLUMN phone VARCHAR(255) NULL',
  'SELECT 1');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
SET @addr_nullable := (
  SELECT IS_NULLABLE FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'doctor_clinics' AND COLUMN_NAME = 'address'
);
--> statement-breakpoint
SET @ddl := IF(@addr_nullable = 'NO',
  'ALTER TABLE doctor_clinics MODIFY COLUMN address TEXT NULL',
  'SELECT 1');
--> statement-breakpoint
PREPARE stmt FROM @ddl;
--> statement-breakpoint
EXECUTE stmt;
--> statement-breakpoint
DEALLOCATE PREPARE stmt;
--> statement-breakpoint
-- Scrub the fabricated values already written by the old provisioning. Only
-- the EXACT placeholder strings are cleared — a doctor who genuinely set
-- their own value is untouched.
UPDATE doctor_clinics SET phone = NULL WHERE phone = '+91 98765 43210';
--> statement-breakpoint
UPDATE doctor_clinics SET address = NULL WHERE address = 'SkoraCare Health Center';
