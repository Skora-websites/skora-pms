-- 0030: MedSwift invariant columns (spec audit 2026-12).
--
-- Two product invariants must be enforced at the DATABASE layer, not only in
-- guards and UI (spec §2 "zero tolerance", all three layers):
--
--   Invariant A — doctors can never create/reschedule/cancel appointments.
--   Every appointment records WHO booked it. 'DOCTOR' is not a legal value,
--   so even a bug that bypassed the permission revoke (drizzle/0019) and the
--   action-level hard-reject (app/doctor/appointments/actions.ts) could not
--   land a doctor-authored row.
--
--   Invariant B — SOS emergencies originate ONLY from the native apps
--   (ios | android). The column is the DB-side half of the mobile-only gate;
--   the API/UI half is the Capacitor bridge check + the platform header.
--
-- Both columns are NULLABLE on purpose: legacy rows predate the columns and
-- keep NULL rather than being back-filled with a guess. The CHECK still holds
-- for every new write because the write paths now always set a value.

ALTER TABLE `appointments` ADD COLUMN `booked_by_role` ENUM('RECEPTIONIST','PATIENT','OWNER') NULL;
--> statement-breakpoint
ALTER TABLE `appointments` ADD CONSTRAINT `appointments_booked_by_role_chk`
  CHECK (`booked_by_role` IN ('RECEPTIONIST','PATIENT','OWNER'));
--> statement-breakpoint
ALTER TABLE `sos_requests` ADD COLUMN `source_platform` ENUM('ios','android') NULL;
--> statement-breakpoint
ALTER TABLE `sos_requests` ADD CONSTRAINT `sos_requests_source_platform_chk`
  CHECK (`source_platform` IN ('ios','android'));
--> statement-breakpoint
-- Invariant A, grant layer: migration 0019 revoked only 'appointments-create'
-- from the SYSTEM Doctor role, but drizzle/0013 had granted the doctor role
-- the full scheduling action set. Rescheduling (edit) and cancelling are the
-- same product boundary as creating — revoke the rest. Re-runnable.
DELETE rhp FROM role_has_permissions rhp
  JOIN roles r ON r.id = rhp.role_id
  JOIN permissions p ON p.id = rhp.permission_id
  WHERE r.name = 'Doctor' AND r.doctor_id IS NULL
    AND p.name IN ('appointments-edit', 'appointments-delete', 'appointments-cancel');
