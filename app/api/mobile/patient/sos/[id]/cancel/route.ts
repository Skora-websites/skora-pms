import { cancelSos } from "@/lib/dispatch/actions";
import { requireMobileUser, withApi, ApiError, csrfGuard, redirectError } from "@/app/api/mobile/_helpers";
import { codeForStatus } from "@/lib/api/error-codes";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * POST /api/mobile/patient/sos/{id}/cancel — the patient cancels their own
 * SOS request. Delegates to the SAME `cancelSos` action the web tracker
 * uses, so ownership scoping and the cancel rules cannot drift between the
 * two clients.
 *
 * Cancels a pending (unclaimed) request — doctors' feeds drop it and every
 * outstanding offer dies — and also an accepted request: the en-route
 * doctor's open case is closed, they are notified directly, and the patient's
 * tracker flips to the cancelled state. Terminal requests (completed,
 * expired, already cancelled) are refused by the action, not silently ignored.
 *
 * Ownership is enforced inside the action: the row is updated only where the
 * request's patient_id matches the authenticated patient.
 */
export const POST = withApi<
  [{ params: Promise<{ id: string }> }]
>(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  // CSRF (audit V4) — same convention as every other state-changing route in
  // this namespace. Native-app fetches carry no Origin header, so they pass
  // untouched; a browser POST from a foreign origin is refused before any
  // state changes.
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const actor = await requireMobileUser();
  if (actor instanceof Response) return actor;

  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    throw new ApiError("VALIDATION_FAILED", "Invalid request.", 400);
  }

  // The decision function: role floor + object scope — another patient's
  // SOS request answers the 404-equivalent before the cancel flow runs.
  const gate = await authorizeObject(actor, "sos", "update", "sos-case", requestId);
  if (!gate.ok) return denialResponse(gate, request);

  const statusFor: Record<string, number> = {
    "Emergency request not found.": 404,
    "This request can no longer be cancelled.": 409,
  };

  try {
    const result = await cancelSos(requestId);
    if (result.error) {
      throw new ApiError(codeForStatus(statusFor[result.error] ?? 400), result.error, statusFor[result.error] ?? 400);
    }
    return { data: { cancelled: true } };
  } catch (err) {
    const guarded = redirectError(err);
    if (guarded) throw new ApiError(codeForStatus(guarded.status), "Forbidden", guarded.status);
    throw err;
  }
});
