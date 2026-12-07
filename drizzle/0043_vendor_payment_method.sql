-- 0043: "Pay to Vendor" payment method for test bookings (+ missing "credit").
--
-- Booking audit §5.6: the test-booking form's Payment Method gains "Pay to
-- Vendor" — the patient pays the vendor directly at the collection center.
-- The clinic records no income (no transaction row; the bill settles in full
-- with the vendor as the collector), so billings.payment_method needs the
-- "vendor" enum value. The test_bookings column is varchar and needs nothing.
--
-- Also adds "credit", which lib/db/schema.ts has always declared but no
-- earlier migration ever applied — billMethodOf("pending") maps the "pending"
-- payment method to "credit", so every pay-later booking would have failed
-- against the old enum. Re-runnable: MODIFY is idempotent.
--> statement-breakpoint
ALTER TABLE `billings`
  MODIFY `payment_method` enum('upi','cash','card','netbanking','credit','vendor') NULL;
