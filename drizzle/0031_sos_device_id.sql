-- 0031: SOS device attestation column (spec audit 2026-12, remediation S1/S2).
--
-- Invariant B hardening: alongside `source_platform` (0030), record the
-- `X-Device-ID` header the native shells send on every SOS trigger. This is
-- the join key for single-active-device binding and lets support/audit answer
-- "which physical device raised this emergency" — a DPDP-grade question the
-- platform header alone cannot answer.
--
-- Nullable on purpose: rows written before this column (and triggers from a
-- shell that does not yet send the header) keep NULL. When
-- SOS_REQUIRE_NATIVE_PLATFORM=1 the write paths REJECT a trigger with no
-- device id, so every strict-mode row carries one.
--
-- Length 128: enough for a UUID / Expo install id / vendor ad id; oversized
-- values are truncated by the write path before insert.

ALTER TABLE `sos_requests` ADD COLUMN `source_device_id` VARCHAR(128) NULL;
--> statement-breakpoint
ALTER TABLE `sos_requests` ADD INDEX `sos_requests_source_device_id_index` (`source_device_id`);
