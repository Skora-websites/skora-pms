import { updateDoctorLocation } from "@/lib/dispatch/actions";
import { requireDoctorActor, withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { parseBody } from "@/lib/api/validate";
import { sosLocationSchema } from "@/lib/domains/sos/schemas";

export const runtime = "nodejs";

/**
 * POST /api/mobile/doctor/sos/location — live GPS ping from the native app's
 * background task (spec Flow 2: 4-second cadence while on duty).
 *
 * Delegates to the same `updateDoctorLocation` action the web panel drives —
 * ownership (only the accepting doctor of an open case), coordinate
 * validation and the patient-tracker broadcast all live there. Body:
 * { requestId, latitude, longitude }.
 */
export const POST = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const actor = await requireDoctorActor();
  if (actor instanceof Response) return actor;

  const body = await parseBody(request, sosLocationSchema);

  const result = await updateDoctorLocation(body.requestId, body.latitude, body.longitude);
  if (result.error) throw new ApiError("VALIDATION_FAILED", result.error, 400);
  return { data: { updated: true } };
});
