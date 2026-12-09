-- 0049: payment_method on appointments.
--
-- Booking audit round 3, item 1: the Book Appointment form records how the
-- visit will be paid ("Pay to Vendor" included — the patient settles with
-- the vendor directly, mirroring test bookings §5.6). Nullable: legacy rows
-- predate the field and render as "Pending" in the UI.
--> statement-breakpoint
ALTER TABLE `appointments`
  ADD COLUMN `payment_method` VARCHAR(50) NULL;
