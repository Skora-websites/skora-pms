-- 0039: Upcoming Appointments modules for the system Receptionist role.
--
-- Nav audit §1.3: the appointment-facing modules (Home Visits, Shop — the
-- admin sidebar's "Upcoming Appointments" group) must be reachable by front
-- desk staff. Consultations / Online Consultations stay doctor-only via
-- DOCTOR_ONLY_PATHS (a deliberate product boundary, unchanged here).
--
-- scripts/seed.ts carries the same grants for fresh installs; this migration
-- brings already-seeded databases in line without a reseed. Fully
-- re-runnable: every insert is guarded.
--> statement-breakpoint
-- Parent rows first, so the child insert below can resolve them by name.
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT m.name, 'web', NULL, NOW(), NOW()
  FROM (SELECT 'home-visit' AS name UNION ALL SELECT 'shop') m
 WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = m.name);
--> statement-breakpoint
-- Child rows, parented dynamically so this does not hard-code ids.
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT CONCAT(p.name, '-', c.suffix), 'web', p.id, NOW(), NOW()
  FROM permissions p
  JOIN (SELECT 'list' AS suffix
        UNION ALL SELECT 'create'
        UNION ALL SELECT 'edit'
        UNION ALL SELECT 'delete') c
 WHERE p.name = 'home-visit'
   AND NOT EXISTS (
     SELECT 1 FROM permissions existing
      WHERE existing.name = CONCAT(p.name, '-', c.suffix));
--> statement-breakpoint
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT 'shop-view', 'web', p.id, NOW(), NOW()
  FROM permissions p
 WHERE p.name = 'shop'
   AND NOT EXISTS (SELECT 1 FROM permissions WHERE name = 'shop-view');
--> statement-breakpoint
-- Grant parents + children to the SYSTEM Receptionist role.
INSERT IGNORE INTO role_has_permissions (permission_id, role_id)
SELECT p.id, r.id
  FROM permissions p
  JOIN roles r ON r.doctor_id IS NULL AND r.name = 'Receptionist'
 WHERE (p.name = 'home-visit' OR p.name = 'shop'
        OR p.name IN ('home-visit-list', 'home-visit-create', 'home-visit-edit', 'home-visit-delete', 'shop-view'))
   AND NOT EXISTS (
     SELECT 1 FROM role_has_permissions existing
      WHERE existing.permission_id = p.id AND existing.role_id = r.id);
