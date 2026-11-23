import "server-only";

import { requireDoctorActor, anchorDoctorId, apiError, apiOk } from "@/app/api/mobile/_helpers";
import { getAppointmentById } from "@/lib/queries/doctor";
import { parseConsultationWithAi } from "@/lib/ai/scribe";

export const runtime = "nodejs";

/**
 * POST /api/mobile/doctor/consultations/[appointmentId]/ai-scribe
 * (also aliased at /api/v1/doctor/consultations/[appointmentId]/ai-scribe)
 *
 * Accepts raw audio transcript or doctor voice notes, extracts structured
 * clinical notes, medications, examination findings, and vitals.
 */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ appointmentId: string }> }
) {
  const user = await requireDoctorActor();
  if (user instanceof Response) return user;

  const { appointmentId: raw } = await params;
  const appointmentId = Number(raw);
  if (!Number.isInteger(appointmentId)) {
    return apiError("Invalid appointment id", 400);
  }

  const doctorId = anchorDoctorId(user);
  const appointment = await getAppointmentById(doctorId, appointmentId);
  if (!appointment) {
    return apiError("Appointment not found", 404);
  }

  try {
    const body = await req.json();
    const rawNotes = (body?.rawNotes || body?.transcript || body?.text || "").trim();

    if (!rawNotes) {
      return apiError("No transcription or notes provided", 400);
    }

    const structured = await parseConsultationWithAi(rawNotes);
    return apiOk(structured);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to process AI scribe";
    return apiError(message, 500);
  }
}
