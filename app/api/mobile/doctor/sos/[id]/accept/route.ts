import { acceptSos } from "@/lib/dispatch/actions";
import { requireMobileUser, withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/** POST /api/mobile/doctor/sos/{id}/accept — atomic claim; first doctor wins. */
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
  const result = await acceptSos(requestId);
  if (result.error) throw new ApiError("CONFLICT", result.error, 409);
  // The plaintext arrival code is issued ONCE, at accept, to the accepting
  // doctor's client. The web panel gets it through the server action; the
  // native app needs it here — without it the navigation screen's start-code
  // entry can never be completed and the case dead-ends at arrival.
  return { data: { accepted: true, otp: result.otp, etaMinutes: result.etaMinutes } };
});
