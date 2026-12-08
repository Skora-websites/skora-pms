-- 0046: backfill the Upcoming Appointments modules for existing managers.
--
-- Roles/permissions audit round 2 §1: DEFAULT_MANAGER_MODULES (D2) gained
-- home-visit / consultations / online-consultations (nav audit §1.3), but
-- migration 0040 only backfilled the action CHILDREN of modules a manager
-- already held — managers created before those parents existed still lack
-- them, so the Upcoming Appointments group never lights up for them (it
-- works for receptionists, whose SYSTEM role template carries the modules).
-- This grants each missing default module parent AND its action children to
-- every manager user. Owners can still trim afterwards (replace semantics).
-- Fully re-runnable: every insert is guarded.
--> statement-breakpoint
-- Parent rows first (in case the catalog itself predates a module name).
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT m.name, 'web', NULL, NOW(), NOW()
  FROM (
    SELECT 'dashboard' AS name UNION ALL SELECT 'schedule' UNION ALL
    SELECT 'registrations' UNION ALL SELECT 'appointments' UNION ALL
    SELECT 'follow-up' UNION ALL SELECT 'income-expense' UNION ALL
    SELECT 'test-booking' UNION ALL SELECT 'billing' UNION ALL
    SELECT 'home-visit' UNION ALL SELECT 'consultations' UNION ALL
    SELECT 'online-consultations' UNION ALL SELECT 'shop'
  ) m
 WHERE NOT EXISTS (SELECT 1 FROM permissions WHERE name = m.name);
--> statement-breakpoint
-- Action children for every parent that has them.
INSERT INTO permissions (name, guard_name, parent_id, created_at, updated_at)
SELECT CONCAT(p.name, '-', c.suffix), 'web', p.id, NOW(), NOW()
  FROM permissions p
  JOIN (SELECT 'list' AS suffix
        UNION ALL SELECT 'create'
        UNION ALL SELECT 'edit'
        UNION ALL SELECT 'delete') c
 WHERE p.parent_id IS NULL
   AND p.name IN ('dashboard', 'schedule', 'registrations', 'appointments',
                  'follow-up', 'income-expense', 'test-booking', 'billing',
                  'home-visit', 'consultations', 'online-consultations', 'shop')
   AND NOT EXISTS (
     SELECT 1 FROM permissions existing
      WHERE existing.name = CONCAT(p.name, '-', c.suffix));
--> statement-breakpoint
-- Grant every default module parent + its children to every manager user.
INSERT IGNORE INTO model_has_permissions (permission_id, model_id, model_type)
SELECT perm.id, mhp.model_id, mhp.model_type
  FROM model_has_permissions mhp
  JOIN users u ON u.id = mhp.model_id
              AND mhp.model_type = 'App\\Models\\User'
              AND u.role = 'manager'
  JOIN permissions held ON held.id = mhp.permission_id
                       AND held.parent_id IS NULL
  JOIN permissions perm ON perm.name IN (
        'dashboard', 'schedule', 'registrations', 'appointments', 'follow-up',
        'income-expense', 'test-booking', 'billing', 'home-visit',
        'consultations', 'online-consultations', 'shop')
    OR perm.parent_id IN (
        SELECT p2.id FROM permissions p2
         WHERE p2.name IN ('dashboard', 'schedule', 'registrations', 'appointments',
                           'follow-up', 'income-expense', 'test-booking', 'billing',
                           'home-visit', 'consultations', 'online-consultations', 'shop'))
 WHERE NOT EXISTS (
   SELECT 1 FROM model_has_permissions existing
    WHERE existing.permission_id = perm.id
      AND existing.model_id = mhp.model_id
      AND existing.model_type = mhp.model_type);
