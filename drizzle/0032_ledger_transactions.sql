-- 0032: Owner/doctor commission split ledger (spec audit 2026-12, remediation S3).
--
-- Flow 5 of the MedSwift spec: every paid bill (OPD or SOS) must produce an
-- immutable money-split row — how much of the net belongs to the doctor and
-- how much to the business owner. Until now the money paths stopped at the
-- `billings` + `transactions` rows and the split existed nowhere at rest.
--
-- Design:
--   - ONE row per bill (UNIQUE billing_id). Written idempotently by
--     lib/billing/ledger.ts `recordLedgerSplit(billId)` at every point a
--     bill reaches `paid` (bill creation, credit collection, bill edit,
--     Razorpay verify). Re-running can never double-split.
--   - `case_type` records which product the money came from; the SOS case is
--     found via `sos_cases.billing_id`, everything else is OPD.
--   - The commission percent is SNAPSHOTTED per row from
--     `businesses.commission_percent` (added below) so a later rate change
--     never rewrites history.
--   - GST: `tax_amount` is collected on behalf of the government and is
--     excluded from the split — commission applies to the NET
--     (gross − tax). Healthcare services are generally GST-exempt in India,
--     so tax_amount is usually 0; the column exists so itemized/pharmacy
--     bills split correctly when it is not.
--   - `doctor_payout` is the RESIDUAL (net − owner_commission) so the three
--     money columns always sum exactly, whatever the rounding.
--   - `status` starts PENDING (split computed, transfer not yet moved);
--     `razorpay_transfer_id` is where a future Razorpay Route settlement
--     lands. REVERSED marks a refunded bill.

CREATE TABLE `ledger_transactions` (
  `id` bigint NOT NULL AUTO_INCREMENT,
  `billing_id` bigint NOT NULL,
  `case_type` ENUM('OPD','SOS') NOT NULL,
  `business_id` bigint NULL,
  `clinic_id` bigint NULL,
  `doctor_id` bigint NOT NULL,
  `gross_amount` DECIMAL(12,2) NOT NULL,
  `tax_amount` DECIMAL(12,2) NOT NULL DEFAULT 0,
  `net_amount` DECIMAL(12,2) NOT NULL,
  `commission_percent` DECIMAL(5,2) NOT NULL DEFAULT 0,
  `owner_commission` DECIMAL(12,2) NOT NULL DEFAULT 0,
  `doctor_payout` DECIMAL(12,2) NOT NULL DEFAULT 0,
  `status` ENUM('PENDING','SETTLED','REVERSED') NOT NULL DEFAULT 'PENDING',
  `razorpay_transfer_id` VARCHAR(64) NULL,
  `created_at` TIMESTAMP NULL,
  `updated_at` TIMESTAMP NULL,
  `settled_at` TIMESTAMP NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `ledger_transactions_billing_unique`(`billing_id`),
  INDEX `ledger_transactions_business_status_index`(`business_id`, `status`),
  INDEX `ledger_transactions_doctor_index`(`doctor_id`),
  INDEX `ledger_transactions_case_type_index`(`case_type`),
  CONSTRAINT `ledger_transactions_billing_foreign` FOREIGN KEY (`billing_id`) REFERENCES `billings`(`id`) ON DELETE CASCADE,
  CONSTRAINT `ledger_transactions_business_foreign` FOREIGN KEY (`business_id`) REFERENCES `businesses`(`id`) ON DELETE SET NULL,
  CONSTRAINT `ledger_transactions_doctor_foreign` FOREIGN KEY (`doctor_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);

--> statement-breakpoint

-- Per-business commission rate the split snapshots from. 20% is the default
-- platform take for SOS dispatch; owners edit it per business (P1 item 6
-- will expose it in the admin UI). Solo practices (owner == doctor) split
-- with themselves — the row is bookkeeping, not a cash movement.
ALTER TABLE `businesses` ADD COLUMN `commission_percent` DECIMAL(5,2) NOT NULL DEFAULT 20.00;
