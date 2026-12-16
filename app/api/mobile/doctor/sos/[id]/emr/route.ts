import { saveSosEmr, type SosEmrInput } from "@/lib/dispatch/actions";
import { requireMobileUser, apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * POST /api/mobile/doctor/sos/{id}/emr — persist the emergency EMR document
 * (migration 0038). Idempotent per case (upsert), which is what makes the
 * mobile offline queue safe to replay: a queued submission re-sent after
 * connectivity returns simply overwrites with the newest local copy.
 *
 * Body: { vitals: {bp,pulse,spo2,temp}, medications: string[],
 *         prescription: string, transferRecommended: boolean }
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
  if (!Number.isInteger(requestId) || requestId <= 0) return apiError("Invalid request.", 400);

  let body: SosEmrInput;
  try {
    body = (await request.json()) as SosEmrInput;
  } catch {
    return apiError("Invalid input.", 400);
  }
  if (!body || typeof body !== "object") {
    return apiError("Invalid input.", 400);
  }

  const result = await saveSosEmr(requestId, body);
  if (result.error) return apiError(result.error, 400);
  return apiOk({ saved: true });
}
