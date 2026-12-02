import { requestMaskedCall } from "@/lib/dispatch/actions";
import { requirePatientActor, apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

/**
 * POST /api/mobile/patient/sos/{id}/call — bridge a masked voice call to
 * the accepted doctor (remediation S6, spec Flow 4.2).
 *
 * Neither party sees the other's real number: Exotel calls the requester
 * first, then bridges to the other party, and both see the configured
 * virtual number. The server records only the call sid + a per-case count
 * (rate cap: MAX_MASKED_CALLS_PER_CASE).
 *
 * Unconfigured deployment (no Exotel env): 503 with code
 * MASKED_CALL_UNAVAILABLE — the app hides the call affordance on that code.
 *
 * Ownership is enforced inside `requestMaskedCall`: only the case's patient
 * or its accepted doctor may place a call, and a foreign id looks exactly
 * like a miss.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const actor = await requirePatientActor();
  if (actor instanceof Response) return actor;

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
