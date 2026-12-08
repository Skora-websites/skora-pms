-- 0047: persist the last SMTP send outcome on mail_settings.
--
-- Mail audit: the admin had NO way to see WHY SMTP failed — sendMailDetailed
-- logged to console, which nobody on a production deployment can read. The
-- Email Setup page now shows the last error/last successful send directly.
--> statement-breakpoint
ALTER TABLE `mail_settings` ADD COLUMN `last_error` VARCHAR(500) NULL;
--> statement-breakpoint
ALTER TABLE `mail_settings` ADD COLUMN `last_attempt_at` TIMESTAMP NULL;
--> statement-breakpoint
ALTER TABLE `mail_settings` ADD COLUMN `last_success_at` TIMESTAMP NULL;
