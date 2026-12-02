import { triggerSos } from "@/lib/dispatch/actions";
import { requirePatientActor, apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

/**
 * POST /api/mobile/patient/sos/trigger — one-tap SOS dispatch from the
 * native app.
 *
 * Delegates to the SAME server action the web shell uses, so every guard
 * applies identically: Invariant B platform attestation (X-Client-Platform +
 * X-Device-ID — strict mode rejects their absence), rate limits, the
 * single-active-request guard, discovery, offers, SSE fan-out. The route
 * just reshapes JSON → FormData; there is no second implementation of the
 * dispatch rules anywhere.
 *
 * Body: { latitude, longitude, radius_km?, complaint?, notes? }
 */
export async function POST(request: Request) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const actor = await requirePatientActor();
  if (actor instanceof Response) return actor;

  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return apiError("Invalid input.", 400);
  }

  const fd = new FormData();
  for (const key of ["latitude", "longitude", "radius_km", "complaint", "notes"] as const) {
    if (body[key] !== undefined && body[key] !== null) fd.set(key, String(body[key]));
  }

  const result = await triggerSos({ error: null }, fd);
  if (result.error) return apiError(result.error, 400);
  return apiOk({ requestId: result.requestId });
}
