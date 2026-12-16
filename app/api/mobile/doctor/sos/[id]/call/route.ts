import { requestMaskedCall } from "@/lib/dispatch/actions";
import { requireMobileUser, apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * POST /api/mobile/doctor/sos/{id}/call — bridge a masked voice call to the
 * patient (remediation S6, spec Flow 4.2). The doctor-side twin of the
 * patient call route; same ownership rules, same rate cap, same masking —
 * all enforced inside `requestMaskedCall`.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const actor = await requireMobileUser();
  if (actor instanceof Response) return actor;
  const gate = await authorizeFloor(actor, "sos", "update");
  if (!gate.ok) return denialResponse(gate);

  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    return apiError("Invalid request.", 400);
  }

  const result = await requestMaskedCall(requestId);
  if (result.error) {
    return apiError(result.error, result.code === "MASKED_CALL_UNAVAILABLE" ? 503 : 400);
  }
  return apiOk({ connected: true });
}
