import { updateDoctorLocation } from "@/lib/dispatch/actions";
import { requireDoctorActor, apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";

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
export async function POST(request: Request) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const actor = await requireDoctorActor();
  if (actor instanceof Response) return actor;

  let body: { requestId?: unknown; latitude?: unknown; longitude?: unknown };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return apiError("Invalid input.", 400);
  }

  const requestId = Number(body.requestId);
  const latitude = Number(body.latitude);
  const longitude = Number(body.longitude);
  if (!Number.isInteger(requestId) || requestId <= 0) return apiError("Invalid request.", 400);

  const result = await updateDoctorLocation(requestId, latitude, longitude);
  if (result.error) return apiError(result.error, 400);
  return apiOk({ updated: true });
}
