-- 0040: Manager action permissions — grant the action children of every
-- module a manager already holds directly.
--
-- Roles/permissions audit §2.4: the manager template (D2) is FULL clinic ops,
-- but createManager historically granted only the module PARENT rows
-- ("billing", "appointments", …). The nav lights up, yet every write action
-- guards the child name ("billing-create", "appointments-edit") and fails —
-- the manager sees buttons they cannot use. Booking explicitly depends on
-- this: "Book Appointment" is gated on "appointments-create", which a default
-- manager never received.
--
-- Grants the children of each directly-held parent to every manager user.
-- Owners can trim afterwards via the permissions editor (replace semantics).
-- scripts/seed.ts's createManager does the same for NEW managers. Fully
-- re-runnable: every insert is guarded.
--> statement-breakpoint
INSERT IGNORE INTO model_has_permissions (permission_id, model_id, model_type)
SELECT c.id, mhp.model_id, mhp.model_type
  FROM model_has_permissions mhp
  JOIN users u ON u.id = mhp.model_id
              AND mhp.model_type = 'App\\Models\\User'
              AND u.role = 'manager'
  JOIN permissions p ON p.id = mhp.permission_id
                    AND p.parent_id IS NULL
  JOIN permissions c ON c.parent_id = p.id
 WHERE NOT EXISTS (
     SELECT 1 FROM model_has_permissions existing
      WHERE existing.permission_id = c.id
        AND existing.model_id = mhp.model_id
        AND existing.model_type = mhp.model_type);
