-- 0050: DB-backed package catalog.
--
-- Packages audit: the pricing plans used to be a hardcoded array
-- (lib/packages/config.ts PACKAGE_PLANS) — creating a new plan meant a code
-- deploy. This table is the source of truth the super admin edits: name,
-- prices (paise), staff seats and the two module-backed feature gates
-- (role_management, multi_vendor_lab_tests). Migration seeds the three
-- bootstrap plans so every packageId already written to users.package_id and
-- package_payments keeps resolving.
--> statement-breakpoint
CREATE TABLE `packages` (
  `id` VARCHAR(50) NOT NULL,
  `name` VARCHAR(255) NOT NULL,
  `description` TEXT NULL,
  `monthly_amount` INT NOT NULL,
  `yearly_amount` INT NOT NULL,
  `staff_seats` INT NOT NULL DEFAULT 1,
  `role_management` BOOLEAN NOT NULL DEFAULT FALSE,
  `multi_vendor_lab_tests` BOOLEAN NOT NULL DEFAULT FALSE,
  `is_active` BOOLEAN NOT NULL DEFAULT TRUE,
  `badge` VARCHAR(100) NULL,
  `sort_order` INT NOT NULL DEFAULT 0,
  `created_at` TIMESTAMP NULL,
  `updated_at` TIMESTAMP NULL,
  PRIMARY KEY (`id`)
);
--> statement-breakpoint
INSERT INTO `packages`
  (`id`, `name`, `monthly_amount`, `yearly_amount`, `staff_seats`, `role_management`, `multi_vendor_lab_tests`, `is_active`, `sort_order`)
VALUES
  ('package-1', 'Package 1', 79900, 799000, 1, FALSE, FALSE, TRUE, 0),
  ('package-2', 'Package 2', 129900, 1299000, 3, TRUE, TRUE, TRUE, 1),
  ('package-3', 'Package 3', 249900, 2499000, 5, TRUE, TRUE, TRUE, 2);
