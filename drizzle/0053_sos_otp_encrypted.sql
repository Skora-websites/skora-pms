-- 0053: SOS identity code stored encrypted at rest (patient-visible OTP).
--
-- Product decision (user-directed, Dec 2026): the patient reads the 6-digit
-- code out at the door, so the status route must be able to serve it to the
-- request owner. The sha256 digest (`patient_otp`) keeps the doctor-side
-- verify path byte-identical; this column holds the code in the app's
-- authenticated-encryption format (lib/security/crypto.ts, keyed by
-- SECRETS_ENCRYPTION_KEY) and is never exposed through the generic CRUD layer.
--
-- Re-runnable: guarded by INFORMATION_SCHEMA.
--> statement-breakpoint
ALTER TABLE sos_cases
  ADD COLUMN IF NOT EXISTS patient_otp_encrypted VARCHAR(255) NULL AFTER patient_otp;
