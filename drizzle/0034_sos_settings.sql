-- 0034: Owner-editable SOS pricing settings (spec audit 2026-12, P1 item 6).
--
-- Flow 5 of the MedSwift spec: SOS pricing and surge rules are set by the
-- Business Owner, not hardcoded in env. Until now the fare lived in
-- `SOS_FARE` env constants (lib/config.ts) — global, invisible to owners.
--
-- MODEL:
--   - One row per business (UNIQUE business_id). A business with no row bills
--     at the env defaults — zero behaviour change on deploy.
--   - The fare for a completed SOS is resolved from the ACCEPTING doctor's
--     clinic → business (sos_cases.clinic_id → business_clinics), so a
--     multi-clinic business can only have one pricing profile; per-clinic
--     pricing would need a clinic-keyed table and is deliberately not built
--     until asked for.
--   - Surge: `surge_active` + `surge_multiplier` (1.00 = off). The owner
--     flips it manually; an automatic demand-based surge is future work.
--   - Radius stays global (patient-chosen 1-50 km at trigger): a per-business
--     radius has no meaning before a doctor/clinic is matched, so no radius
--     column here — do not add one without a trigger-time business resolver.
--
-- The admin UI (app/admin/settings) writes this row; the completion billing
-- path (lib/dispatch/actions.ts billSosCase) reads it.

CREATE TABLE `sos_settings` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `business_id` bigint NOT NULL,
  `base_fare` DECIMAL(10,2) NOT NULL DEFAULT 100.00,
  `per_km` DECIMAL(10,2) NOT NULL DEFAULT 25.00,
  `min_fare` DECIMAL(10,2) NOT NULL DEFAULT 100.00,
  `surge_multiplier` DECIMAL(4,2) NOT NULL DEFAULT 1.00,
  `surge_active` BOOLEAN NOT NULL DEFAULT FALSE,
  `created_at` TIMESTAMP NULL,
  `updated_at` TIMESTAMP NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `sos_settings_business_unique`(`business_id`),
  CONSTRAINT `sos_settings_business_foreign` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE CASCADE
);
