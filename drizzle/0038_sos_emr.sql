-- 0038: Emergency EMR persistence (spec audit 2026-12, Flow 6.3 + Flow 4.4).
--
-- Found during the offline-queue work: the emergency EMR the doctor records
-- on screen 9 (vitals, administered medications, quick e-Rx, hospital
-- transfer flag) was NEVER persisted — completeSos flipped the case status
-- and billed, and the clinical payload evaporated. Even fully online, the
-- emergency clinical record did not exist at rest, which is both a
-- medico-legal hole and a DPDP record-keeping gap.
--
-- Design: one JSON column on sos_cases (`emr_data`) rather than a
-- fully-normalized table. The EMR is a single-writer, single-document record
-- per case (the accepting doctor, written once, upserted until completion);
-- there is no query surface that needs to index inside it. If analytics ever
-- needs structured vitals, promote columns then.
--
-- `emr_recorded_at` is the server-accepted timestamp (not client clock) and
-- drives the audit trail. Nullable: cases completed before this migration
-- keep NULL — their clinical content is unrecoverable and must stay honestly
-- absent rather than back-filled with a guess.

ALTER TABLE `sos_cases` ADD COLUMN `emr_data` JSON NULL;
--> statement-breakpoint
ALTER TABLE `sos_cases` ADD COLUMN `emr_recorded_at` TIMESTAMP NULL;
