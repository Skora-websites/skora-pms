import "server-only";

import { and, eq, inArray, isNull } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  modelHasPermissions,
  modelHasRoles,
  permissions,
  roleHasPermissions,
  roles,
  users,
} from "@/lib/db/schema";

const USER_MODEL = "App\\Models\\User";

/**
 * Default doctor module set (D3 clinical core), kept in sync with
 * DEFAULT_DOCTOR_MODULE_PERMS in lib/auth/server-permissions.ts. Redefined
 * here so this module stays free of next/navigation imports (that file pulls
 * the redirect-based guards, which this pure repair logic must not need).
 */
const DEFAULT_DOCTOR_MODULE_PERMS = [
  "dashboard",
  "appointments",
  "schedule",
  "follow-up",
  "support",
] as const;

/**
 * Default manager template (D2: FULL clinic ops + finance), kept in sync with
 * DEFAULT_MANAGER_MODULES in app/admin/managers/actions.ts. Defined here
 * because "use server" modules may only export async functions, so the
 * repair path cannot import the const from there.
 */
const DEFAULT_MANAGER_MODULES = [
  "dashboard",
  "schedule",
  "registrations",
  "appointments",
  "follow-up",
  "income-expense",
  "test-booking",
  "billing",
  "home-visit",
  "consultations",
  "online-consultations",
  "shop",
  "roles-permissions",
] as const;

export type RepairResult =
  | { ok: true; repaired: string[] }
  | { ok: false; error: string };

/**
 * Restore a usable default permission set on a staff account that resolves
 * to zero effective permissions (the zero-perms banner's one-click fix).
 *
 *  - doctor: re-link the system Doctor role AND grant the default
 *    clinical-core module permissions directly (the system Doctor role
 *    carries no permission rows of its own — direct grants are the fix).
 *  - receptionist: re-link the system Receptionist role, whose
 *    role_has_permissions template is the effective grant (seed + migration
 *    0039). If that template is empty the DATABASE is missing migrations —
 *    reported as a distinct error, not a silent no-op.
 *  - manager: grant the default manager module template (parents + their
 *    action children), mirroring createManager's day-one set.
 *
 * Every write is idempotent (existing pairs are skipped), so running it on a
 * healthy account changes nothing.
 */
export async function repairStaffAccessGrants(userId: number): Promise<RepairResult> {
  const [user] = await db
    .select({ id: users.id, role: users.role, status: users.status })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  if (!user) return { ok: false, error: "User not found." };
  if (user.role !== "doctor" && user.role !== "receptionist" && user.role !== "manager") {
    return { ok: false, error: "Only doctor, manager or receptionist accounts can be repaired." };
  }

  const repaired: string[] = [];

  /** Grant permissions by name, skipping pairs the user already holds. */
  const grantPermissions = async (names: readonly string[]): Promise<number> => {
    const permRows = await db
      .select({ id: permissions.id })
      .from(permissions)
      .where(inArray(permissions.name, [...names]));
    if (permRows.length === 0) return 0;
    let inserted = 0;
    for (const p of permRows) {
      const [existing] = await db
        .select({ permissionId: modelHasPermissions.permissionId })
        .from(modelHasPermissions)
        .where(
          and(
            eq(modelHasPermissions.modelId, userId),
            eq(modelHasPermissions.modelType, USER_MODEL),
            eq(modelHasPermissions.permissionId, p.id)
          )
        )
        .limit(1);
      if (existing) continue;
      await db
        .insert(modelHasPermissions)
        .values({ permissionId: p.id, modelType: USER_MODEL, modelId: userId });
      inserted += 1;
    }
    return inserted;
  };

  /** Link a system role (doctor_id IS NULL) unless the link already exists. */
  const linkSystemRole = async (roleName: string): Promise<boolean> => {
    const [systemRole] = await db
      .select({ id: roles.id })
      .from(roles)
      .where(and(eq(roles.name, roleName), isNull(roles.doctorId)))
      .limit(1);
    if (!systemRole) return false;
    const [existing] = await db
      .select({ roleId: modelHasRoles.roleId })
      .from(modelHasRoles)
      .where(
        and(
          eq(modelHasRoles.modelId, userId),
          eq(modelHasRoles.modelType, USER_MODEL),
          eq(modelHasRoles.roleId, systemRole.id)
        )
      )
      .limit(1);
    if (existing) return false;
    await db
      .insert(modelHasRoles)
      .values({ roleId: systemRole.id, modelType: USER_MODEL, modelId: userId });
    return true;
  };

  if (user.role === "doctor" || user.role === "receptionist") {
    const roleName = user.role === "doctor" ? "Doctor" : "Receptionist";
    if (await linkSystemRole(roleName)) {
      repaired.push(`${roleName} role link restored`);
    }

    if (user.role === "doctor") {
      const granted = await grantPermissions(DEFAULT_DOCTOR_MODULE_PERMS);
      if (granted > 0) repaired.push(`${granted} clinical-core permission${granted === 1 ? "" : "s"} granted`);
    } else {
      // The Receptionist grant template lives on the ROLE. If it is empty,
      // the database is missing migration 0039 (or the seed) — say so
      // instead of "repairing" into another silent zero.
      const [systemRole] = await db
        .select({ id: roles.id })
        .from(roles)
        .where(and(eq(roles.name, "Receptionist"), isNull(roles.doctorId)))
        .limit(1);
      if (systemRole) {
        const [row] = await db
          .select({ roleId: roleHasPermissions.roleId })
          .from(roleHasPermissions)
          .where(eq(roleHasPermissions.roleId, systemRole.id))
          .limit(1);
        if (!row) {
          return {
            ok: false,
            error:
              "The system Receptionist role itself has no permission grants — run the pending database migrations (0039/0040) or re-seed, then retry.",
          };
        }
      }
    }
  }

  if (user.role === "manager") {
    // Module parents first, then the action children of each granted parent
    // (nav lights up AND the write actions behind it actually pass).
    const parentRows = await db
      .select({ id: permissions.id, name: permissions.name })
      .from(permissions)
      .where(inArray(permissions.name, [...DEFAULT_MANAGER_MODULES]));
    const grantedParents = await grantPermissions(parentRows.map((p) => p.name));
    if (grantedParents > 0) repaired.push(`${grantedParents} module${grantedParents === 1 ? "" : "s"} granted`);

    if (parentRows.length > 0) {
      const childRows = await db
        .select({ name: permissions.name })
        .from(permissions)
        .where(inArray(permissions.parentId, parentRows.map((p) => p.id)));
      const grantedChildren = await grantPermissions(childRows.map((c) => c.name));
      if (grantedChildren > 0) {
        repaired.push(`${grantedChildren} action permission${grantedChildren === 1 ? "" : "s"} granted`);
      }
    }
  }

  if (repaired.length === 0) {
    return { ok: false, error: "Nothing to repair — re-check the account after the database migrations have run." };
  }
  return { ok: true, repaired };
}
