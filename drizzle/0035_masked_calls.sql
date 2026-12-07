-- 0035: Masked voice calling (spec audit 2026-12, remediation S6, Flow 4.2).
--
-- Until now the patient's live tracker served the DOCTOR'S RAW PHONE NUMBER
-- (and the doctor panel could read the patient's), which is exactly the
-- privacy leak the spec's masked-calling requirement exists to prevent.
--
-- The fix has two halves:
--   1. Stop serving raw numbers: both trackers mask the phone (last 4 digits
--      only) and a masked-call bridge connects the two parties without
--      either seeing the other's number (lib/integrations/exotel.ts).
--   2. Track the bridge: one row per case records the last Exotel call sid,
--      when it was placed, and how many — the count doubles as the per-case
--      rate cap (MAX_MASKED_CALLS_PER_CASE in lib/dispatch/actions.ts).
--
-- Nullable everywhere: cases completed before this migration keep NULL.

ALTER TABLE `sos_cases` ADD COLUMN `masked_call_sid` VARCHAR(64) NULL;
--> statement-breakpoint
ALTER TABLE `sos_cases` ADD COLUMN `masked_call_at` TIMESTAMP NULL;
--> statement-breakpoint
ALTER TABLE `sos_cases` ADD COLUMN `masked_call_count` INT NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `sos_cases` ADD INDEX `sos_cases_masked_call_at_index` (`masked_call_at`);
