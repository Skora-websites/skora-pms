-- 0052: standardize the packages table onto the schema collation (F-17).
--
-- The packages DDL (0050) created its columns with utf8mb4_unicode_ci while
-- the other 80 tables are uniform on utf8mb4_uca1400_ai_ci — the one allowed
-- divergence per scripts/check-db-schema.mjs is utf8mb4_bin (JSON blobs).
-- CONVERT TO rebuilds the table's columns and indexes onto the schema
-- collation, clearing both checker failures (mixed set + column divergence).
-- Re-runnable: converting an already-converted table is a no-op rebuild.
--> statement-breakpoint
ALTER TABLE packages CONVERT TO CHARACTER SET utf8mb4 COLLATE utf8mb4_uca1400_ai_ci;
