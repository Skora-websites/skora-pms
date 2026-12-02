import { verifySosOtp } from "@/lib/dispatch/actions";
import { requireDoctorActor, apiError, apiOk, csrfGuard } from "@/app/api/mobile/_helpers";

export const runtime = "nodejs";

/** POST /api/mobile/doctor/sos/{id}/verify-otp — body { otp }; starts the consultation. */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const actor = await requireDoctorActor();
  if (actor instanceof Response) return actor;
  const { id } = await params;
  const requestId = Number(id);
  if (!Number.isInteger(requestId) || requestId <= 0) return apiError("Invalid request.", 400);
  let body: { otp?: string };
  try {
    body = (await request.json()) as { otp?: string };
  } catch {
    return apiError("Invalid input.", 400);
  }
  if (!body.otp) return apiError("Enter the 6-digit code.", 400);
  const result = await verifySosOtp(requestId, body.otp);
  if (result.error) return apiError(result.error, 400);
  return apiOk({ verified: true });
}
