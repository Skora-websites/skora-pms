-- 0054: Practice-operations modules for the system Doctor role.
--
-- The doctor mobile app surfaces Patients / Billing / Home Visits / Test
-- Bookings, whose routes demand the `registrations` / `billing` /
-- `home-visit` / `test-booking` module permissions. The doctor role template
-- carried only the clinical core (Invariant A revokes — drizzle/0019, 0030 —
-- are NOT revisited here), so those screens 403'd for every standalone
-- doctor. Product-owner decision 2026-12-14: doctors run their practice
-- end-to-end — grant the four modules with the receptionist template's
-- action sets.
--
-- scripts/seed.ts carries the same grants for fresh installs; this migration
-- brings already-seeded databases in line without a reseed. Fully
-- re-runnable: every insert is guarded.
--> statement-breakpoint
-- Parent rows first, so the child inserts below can resolve them by name.
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT m.name, 'web', NULL, NOW(), NOW()
  FROM (SELECT 'registrations' AS name
        UNION ALL SELECT 'billing'
        UNION ALL SELECT 'home-visit'
        UNION ALL SELECT 'test-booking') m
 WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = m.name);
--> statement-breakpoint
-- Child action rows, parented dynamically so this does not hard-code ids.
-- Billing additionally carries print + approve (the receptionist template's
-- action set).
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT CONCAT(p.name, '-', c.suffix), 'web', p.id, NOW(), NOW()
  FROM permissions p
  JOIN (
    SELECT 'registrations' AS module, 'list' AS suffix
    UNION ALL SELECT 'registrations', 'create'
    UNION ALL SELECT 'registrations', 'edit'
    UNION ALL SELECT 'registrations', 'delete'
    UNION ALL SELECT 'billing', 'list'
    UNION ALL SELECT 'billing', 'create'
    UNION ALL SELECT 'billing', 'edit'
    UNION ALL SELECT 'billing', 'delete'
    UNION ALL SELECT 'billing', 'print'
    UNION ALL SELECT 'billing', 'approve'
    UNION ALL SELECT 'home-visit', 'list'
    UNION ALL SELECT 'home-visit', 'create'
    UNION ALL SELECT 'home-visit', 'edit'
    UNION ALL SELECT 'home-visit', 'delete'
    UNION ALL SELECT 'test-booking', 'list'
    UNION ALL SELECT 'test-booking', 'create'
    UNION ALL SELECT 'test-booking', 'edit'
    UNION ALL SELECT 'test-booking', 'delete'
  ) c ON c.module = p.name
 WHERE NOT EXISTS (
   SELECT 1 FROM permissions existing
    WHERE existing.name = CONCAT(p.name, '-', c.suffix));
--> statement-breakpoint
-- Grant parents + children to every system Doctor role.
INSERT IGNORE INTO role_has_permissions (permission_id, role_id)
SELECT p.id, r.id
  FROM permissions p
  JOIN roles r ON r.name = 'Doctor' AND r.doctor_id IS NULL
 WHERE (p.name IN ('registrations', 'billing', 'home-visit', 'test-booking')
        OR p.name IN ('registrations-list', 'registrations-create', 'registrations-edit', 'registrations-delete',
                      'billing-list', 'billing-create', 'billing-edit', 'billing-delete', 'billing-print', 'billing-approve',
                      'home-visit-list', 'home-visit-create', 'home-visit-edit', 'home-visit-delete',
                      'test-booking-list', 'test-booking-create', 'test-booking-edit', 'test-booking-delete'))
   AND NOT EXISTS (
     SELECT 1 FROM role_has_permissions existing
      WHERE existing.permission_id = p.id AND existing.role_id = r.id);
