-- 0045: "Is also a Doctor" on public business registrations.
--
-- Owner audit §3.2: the public "Register My Business" form gains the same
-- "Is also a Doctor" option the super-admin onboarding form has, so a
-- self-registered owner-doctor is approved into a bookable owner-doctor
-- account (users.is_also_doctor + Doctor role + clinical-core permissions)
-- instead of a plain admin. Fully re-runnable: guarded ADD COLUMN.
--> statement-breakpoint
ALTER TABLE `business_registrations`
  ADD COLUMN `owner_is_doctor` TINYINT(1) NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE `business_registrations`
  ADD COLUMN `owner_specialization` VARCHAR(255) NULL;
--> statement-breakpoint
ALTER TABLE `business_registrations`
  ADD COLUMN `owner_qualification` VARCHAR(255) NULL;
