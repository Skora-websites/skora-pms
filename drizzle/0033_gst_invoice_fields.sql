-- 0033: GST-compliant invoice fields (spec audit 2026-12, remediation S7).
--
-- Flow 1.5 of the MedSwift spec: receptionists generate itemized
-- GST-compliant OPD invoices. Until now `billings` had a single `tax_amount`
-- column nothing ever wrote, and no GSTIN anywhere — a GST audit question
-- ("which GSTIN billed what, split how?") was unanswerable.
--
-- MODEL (tax-INCLUSIVE, non-breaking):
--   `total_amount` stays the amount the patient actually pays. When a
--   gst_rate > 0 is set, the tax is BACKED OUT of the total:
--     taxable value = total / (1 + rate/100)
--     tax           = total - taxable
--   split CGST/SGST equally (intra-state supply, the default for a clinic
--   billing its own state). `igst_amount` exists for future inter-state
--   supply once seller + place states are modeled; it stays 0 until then.
--   Healthcare consultation remains GST-exempt in India → default rate 0,
--   so every existing bill and flow is untouched.
--
-- `seller_gstin` is snapshotted per bill from `businesses.gstin` (added
-- below) at write time, so a later GSTIN change never rewrites old invoices.

ALTER TABLE `billings` ADD COLUMN `gst_rate` DECIMAL(5,2) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `billings` ADD COLUMN `cgst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `billings` ADD COLUMN `sgst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `billings` ADD COLUMN `igst_amount` DECIMAL(12,2) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `billings` ADD COLUMN `seller_gstin` VARCHAR(15) NULL;
--> statement-breakpoint
ALTER TABLE `billings` ADD COLUMN `place_of_supply` VARCHAR(50) NULL;
--> statement-breakpoint
ALTER TABLE `businesses` ADD COLUMN `gstin` VARCHAR(15) NULL;
