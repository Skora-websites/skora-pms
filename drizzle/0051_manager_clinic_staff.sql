-- 0051: Clinic Staff (roles-permissions) becomes a default manager module.
--
-- Live-site nav report: managers saw no "Business" category and no
-- "Clinic Staff" item because the module was deliberately opt-in and no
-- manager ever held it. Decision (owner, 2026-12): Clinic Staff joins the
-- default manager template (D2 full clinic ops), so managers can manage the
-- doctor roster and receptionist accounts without an owner-side grant.
--
-- Grants the parent plus its action children to every manager user, and
-- backfills any missing roles-permissions catalogue rows (the seed carries
-- the same children). Fully re-runnable: every insert is guarded.
--> statement-breakpoint
-- Parent row first, so the child inserts below can resolve it.
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT 'roles-permissions', 'web', NULL, NOW(), NOW()
 WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = 'roles-permissions');
--> statement-breakpoint
-- Child rows, parented dynamically so this does not hard-code ids.
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT c.name, 'web', p.id, NOW(), NOW()
  FROM permissions p
  JOIN (SELECT 'roles-permissions-view' AS name
        UNION ALL SELECT 'roles-create'
        UNION ALL SELECT 'roles-edit'
        UNION ALL SELECT 'roles-delete'
        UNION ALL SELECT 'staff-create'
        UNION ALL SELECT 'staff-edit'
        UNION ALL SELECT 'staff-delete') c
 WHERE p.name = 'roles-permissions'
   AND NOT EXISTS (
     SELECT 1 FROM permissions existing
      WHERE existing.name = c.name);
--> statement-breakpoint
-- Grant parent + children to every manager user (idempotent).
INSERT IGNORE INTO model_has_permissions (permission_id, model_id, model_type)
SELECT perm.id, u.id, 'App\\Models\\User'
  FROM users u
  JOIN permissions perm
    ON perm.name IN ('roles-permissions', 'roles-permissions-view',
                     'roles-create', 'roles-edit', 'roles-delete',
                     'staff-create', 'staff-edit', 'staff-delete')
 WHERE u.role = 'manager'
   AND NOT EXISTS (
     SELECT 1 FROM model_has_permissions existing
      WHERE existing.permission_id = perm.id
        AND existing.model_id = u.id
        AND existing.model_type = 'App\\Models\\User');
