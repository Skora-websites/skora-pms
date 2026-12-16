import { verifySosOtp } from "@/lib/dispatch/actions";
import { requireMobileUser, withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { parseBody } from "@/lib/api/validate";
import { sosOtpSchema } from "@/lib/domains/sos/schemas";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/** POST /api/mobile/doctor/sos/{id}/verify-otp — body { otp }; starts the consultation. */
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
  const body = await parseBody(request, sosOtpSchema);
  if (!body.otp) throw new ApiError("VALIDATION_FAILED", "Enter the 6-digit code.", 400);
  const result = await verifySosOtp(requestId, body.otp);
  if (result.error) throw new ApiError("VALIDATION_FAILED", result.error, 400);
  return { data: { verified: true } };
});
