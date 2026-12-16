import "server-only";

import { buildCaller } from "./authorize";
import { permissionAnswer, type CapabilityArea, type AuthzOperation } from "./matrix";
import type { CurrentUser } from "@/lib/auth/user";
import { getPracticeDoctorIds } from "@/lib/queries/clinic";
import { businessScopeForUser } from "@/lib/auth/scope";

/**
 * The WEB permission answer (specs/ui-permission-parity; change task 8.1) —
 * the web panels' analogue of `GET /api/mobile/me/permissions`. GENERATED
 * FROM THE SAME MATRIX the enforcement layer reads, with the caller's
 * server-resolved scopes, so what a panel renders as permitted is exactly
 * what `authorizeFloor`/`authorizeObject` will admit (object scope still
 * resolved per record). No client-supplied scope input participates.
 */
export async function webPermissionAnswer(
  user: CurrentUser
): Promise<Record<CapabilityArea, AuthzOperation[]>> {
  const practiceDoctorIds =
    user.role === "doctor" || user.role === "receptionist"
      ? await getPracticeDoctorIds(user.id)
      : null;
  const businessScope =
    user.role === "admin" || user.role === "manager" || user.role === "super_admin"
      ? await businessScopeForUser(user)
      : null;

  const caller = await buildCaller({
    userId: user.id,
    role: user.role,
    practiceDoctorIds,
    businessScope,
  });
  return permissionAnswer(caller.role, caller.grantedModules);
}

/** The one-question form panels use while rendering action controls
 * (specs/ui-permission-parity): may THIS user perform THIS operation? The
 * same matrix + grants the routes enforce — object scope is resolved per
 * record by the routes themselves. */
export async function webMay(
  user: CurrentUser,
  area: CapabilityArea,
  operation: AuthzOperation
): Promise<boolean> {
  const answer = await webPermissionAnswer(user);
  return (answer[area] ?? []).includes(operation);
}
