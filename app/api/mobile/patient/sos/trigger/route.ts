import { triggerSos } from "@/lib/dispatch/actions";
import { requireMobileUser, withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { apiOkResponse, requestIdFor } from "@/lib/api/http";
import { parseBody } from "@/lib/api/validate";
import { sosTriggerSchema } from "@/lib/domains/sos/schemas";
import { readIdempotencyKey, withIdempotency } from "@/lib/api/idempotency";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

const ENDPOINT = "POST /api/mobile/patient/sos/trigger";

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
 * Idempotency (specs/api-platform): with an `Idempotency-Key` header the
 * dispatch runs at most once per key — a dropped-connection retry replays
 * the stored response instead of risking a second emergency write. Keyless
 * callers (old app builds) keep the exact legacy behavior.
 *
 * Body: { latitude, longitude, radius_km?, complaint?, notes? }
 */
export const POST = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;

  const actor = await requireMobileUser();
  if (actor instanceof Response) return actor;
  const gate = await authorizeFloor(actor, "sos", "create");
  if (!gate.ok) return denialResponse(gate);

  // One validation seam: shape + coercion here, business rules in the action.
  const body = await parseBody(request, sosTriggerSchema);

  const fd = new FormData();
  for (const key of ["latitude", "longitude", "radius_km", "complaint", "notes"] as const) {
    if (body[key] !== undefined) fd.set(key, String(body[key]));
  }

  const run = async () => {
    const result = await triggerSos({ error: null }, fd);
    if (result.error) throw new ApiError("VALIDATION_FAILED", result.error, 400);
    return { status: 200, code: null as string | null, body: { requestId: result.requestId } };
  };

  const idempotencyKey = readIdempotencyKey(request);
  if (!idempotencyKey) {
    const { body: data } = await run();
    return { data };
  }

  const { status, body: data, replayed } = await withIdempotency(
    { actorId: actor.id, endpoint: ENDPOINT, key: idempotencyKey, body },
    run
  );
  return apiOkResponse(data, requestIdFor(request), {
    status,
    headers: replayed ? { "Idempotency-Replayed": "true" } : undefined,
  });
});
