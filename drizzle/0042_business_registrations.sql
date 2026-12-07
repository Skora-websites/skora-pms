-- 0042: Business registration requests — public "Register My Business" form.
--
-- Self-serve applications from prospective business owners who were not
-- onboarded through the Super Admin. Submissions land here as `pending`; the
-- Super Admin reviews the queue on /super-admin/businesses and approving one
-- mints the real business + owner via the existing createBusinessOwner flow
-- (credentials emailed to the applicant). The open internet still cannot mint
-- an owner account directly — it can only file a request.
--
-- Applied once by scripts/migrate.ts (recorded in migration_log).

CREATE TABLE `business_registrations` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`owner_name` varchar(100) NOT NULL,
	`owner_email` varchar(255) NOT NULL,
	`owner_phone` varchar(20),
	`business_name` varchar(255) NOT NULL,
	`clinic_name` varchar(255) NOT NULL,
	`clinic_address` varchar(500) NOT NULL,
	`clinic_phone` varchar(20) NOT NULL,
	`doctors_count` int,
	`message` text,
	`status` enum('pending','approved','rejected') DEFAULT 'pending' NOT NULL,
	`reviewed_at` timestamp,
	`created_at` timestamp,
	`updated_at` timestamp,
	CONSTRAINT `business_registrations_id` PRIMARY KEY(`id`)
) DEFAULT CHARSET=utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
--> statement-breakpoint

-- Explicit conversion: CREATE TABLE would otherwise inherit the database
-- default collation (utf8mb4_unicode_ci here), breaking the uniform-collation
-- check (scripts/check-db-schema.mjs, audit G-06 line). Same pattern as
-- migration 0036.
ALTER TABLE `business_registrations` CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
