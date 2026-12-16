import { requireApiUser } from "@/lib/auth/guard";
import { withApi, csrfGuard } from "@/app/api/mobile/_helpers";
import { getPracticeDoctorIds } from "@/lib/queries/clinic";
import { getBusinessScope } from "@/lib/auth/scope";
import { buildCaller } from "@/lib/authz/authorize";
import { permissionAnswer } from "@/lib/authz/matrix";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/me/permissions — the UI parity answer (specs/
 * ui-permission-parity; design D2/D9; change task 1.5).
 *
 * The caller's effective permission answer, GENERATED FROM THE SAME MATRIX
 * the enforcement layer reads — so what the app renders as permitted is
 * exactly what the server will enforce. Scope inputs are server-resolved
 * (practice doctor ids for doctor-tier staff, business scope for the admin
 * tier); nothing here reads client-supplied scope.
 */
export const GET = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "profile", "read");
  if (!gate.ok) return denialResponse(gate);

  // Server-resolved scope per tier (the same resolution the pages use).
  const practiceDoctorIds =
    user.role === "doctor" || user.role === "receptionist"
      ? await getPracticeDoctorIds(user.id)
      : null;
  const businessScope =
    user.role === "admin" || user.role === "manager" || user.role === "super_admin"
      ? await getBusinessScope()
      : null;

  const caller = await buildCaller({
    userId: user.id,
    role: user.role,
    practiceDoctorIds,
    businessScope,
  });

  return {
    data: {
      role: caller.role,
      areas: Object.entries(permissionAnswer(caller.role, caller.grantedModules)).map(
        ([area, operations]) => ({ area, operations })
      ),
    },
  };
});
