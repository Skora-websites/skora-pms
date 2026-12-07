-- 0037: ABDM registry id columns (ADR 002, Phase 0 schema prep).
--
-- The ABDM integration (doc/abdm-interop-spike.md, staged per
-- doc/architecture/adr-002-abdm-staging.md) requires every clinic to carry
-- its Health Facility Registry (HFR) id and every doctor their Healthcare
-- Professional Registry (HPR) id before any sandbox call can reference them.
-- Phase 0 is owner data entry — these nullable columns are where those ids
-- land, so Phase 1 code reads instead of migrating.
--
-- Nullable VARCHARs: no behaviour change; unmapped clinics/doctors keep NULL
-- and stay exactly as functional as today.
--
-- HFR ids look like "IN0512345678" (IN + 10 digits); HPR ids like
-- "docname@hpr.abdm". No CHECK constraints — the registries own validation,
-- and a format change at NHA must not require a migration.

ALTER TABLE `doctor_clinics` ADD COLUMN `hfr_id` VARCHAR(64) NULL;
--> statement-breakpoint
ALTER TABLE `users` ADD COLUMN `hpr_id` VARCHAR(255) NULL;
--> statement-breakpoint
ALTER TABLE `doctor_clinics` ADD INDEX `doctor_clinics_hfr_id_index` (`hfr_id`);
