import { declineSos } from "@/lib/dispatch/actions";
import { requireDoctorActor, withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

/** POST /api/mobile/doctor/sos/{id}/decline — pass on the offered case. */
export const POST = withApi<
  [{ params: Promise<{ id: string }> }]
>(async (request: Request, { params }: { params: Promise<{ id: string }> }) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const actor = await requireDoctorActor();
  if (actor instanceof Response) return actor;
  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) {
    throw new ApiError("VALIDATION_FAILED", "Invalid request.", 400);
  }
  const result = await declineSos(requestId);
  if (result.error) throw new ApiError("CONFLICT", result.error, 409);
  return { data: { declined: true } };
});
