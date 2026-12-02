import { completeSos } from "@/lib/dispatch/actions";
import { requireDoctorActor, apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

/**
 * POST /api/mobile/doctor/sos/{id}/complete — closes the case, bills it at
 * the owner's SOS pricing, and records the ledger split.
 */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const actor = await requireDoctorActor();
  if (actor instanceof Response) return actor;
  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) return apiError("Invalid request.", 400);
  const result = await completeSos(requestId);
  if (result.error) return apiError(result.error, 409);
  return apiOk({ completed: true });
}
