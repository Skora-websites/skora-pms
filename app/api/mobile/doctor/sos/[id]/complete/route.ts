import { completeSos } from "@/lib/dispatch/actions";
import { requireMobileUser, withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * POST /api/mobile/doctor/sos/{id}/complete — closes the case, bills it at
 * the owner's SOS pricing, and records the ledger split.
 */
export const POST = withApi<
  [{ params: Promise<{ id: string }> }]
>(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const actor = await requireMobileUser();
  if (actor instanceof Response) return actor;
  const gate = await authorizeFloor(actor, "sos", "update");
  if (!gate.ok) return denialResponse(gate);
  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    throw new ApiError("VALIDATION_FAILED", "Invalid request.", 400);
  }
  const result = await completeSos(requestId);
  if (result.error) throw new ApiError("CONFLICT", result.error, 409);
  return { data: { completed: true } };
});
