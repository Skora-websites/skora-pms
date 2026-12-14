-- 0055: patient area address for SOS dispatch (doctor pre-accept awareness).
-- Reverse-geocoded at trigger time (Ola Maps, best-effort) so the doctor's
-- offer card + alert screen show WHERE the emergency is, not just how far.
ALTER TABLE sos_requests
  ADD COLUMN area_address VARCHAR(255) NULL AFTER longitude;
