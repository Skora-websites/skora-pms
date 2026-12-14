-- 0056: read-only practice ledger for the system Doctor role.
--
-- The doctor mobile app's Ledger screen reads GET /api/mobile/doctor/
-- income-expense, whose route demands the `income-expense` module permission.
-- The doctor role template (seed + 0054) never carried it, so the Ledger
-- 403'd for every standalone doctor. Grant the module gate + list action
-- only — ledger WRITES (create/edit/delete) stay with reception and the
-- owner on the web panel, mirroring the read-only Invariant A philosophy.
--
-- scripts/seed.ts carries the same grants for fresh installs; this migration
-- brings already-seeded databases in line. Fully re-runnable.
--> statement-breakpoint
-- Parent module row + list child, in case the catalog ever missed them.
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT 'income-expense', 'web', NULL, NOW(), NOW()
 WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = 'income-expense');
--> statement-breakpoint
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT 'income-expense-list', 'web', p.id, NOW(), NOW()
  FROM permissions p
 WHERE p.name = 'income-expense'
   AND NOT EXISTS (SELECT 1 FROM permissions WHERE name = 'income-expense-list');
--> statement-breakpoint
-- Grant the module gate + list action to every system Doctor role.
INSERT IGNORE INTO role_has_permissions (permission_id, role_id)
SELECT p.id, r.id
  FROM permissions p
  JOIN roles r ON r.name = 'Doctor' AND r.doctor_id IS NULL
 WHERE p.name IN ('income-expense', 'income-expense-list')
   AND NOT EXISTS (
     SELECT 1 FROM role_has_permissions existing
      WHERE existing.permission_id = p.id AND existing.role_id = r.id);
