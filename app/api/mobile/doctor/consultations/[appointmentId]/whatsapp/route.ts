import "server-only";

import { requireDoctorActor, anchorDoctorId, apiError, apiOk } from "@/app/api/mobile/_helpers";
import { getAppointmentById, getConsultationIdByAppointment } from "@/lib/queries/doctor";
import { generateFileAccessToken } from "@/lib/security/access-tokens";
import { sendPrescriptionOnWhatsApp, isWhatsAppConfigured } from "@/lib/integrations/whatsapp/client";
import { APP_URL } from "@/lib/config";

export const runtime = "nodejs";

/**
 * POST /api/mobile/doctor/consultations/[appointmentId]/whatsapp
 * (also aliased at /api/v1/doctor/consultations/[appointmentId]/whatsapp)
 *
 * Sends the signed digital prescription PDF link to the patient's WhatsApp.
 */
export async function POST(
  _req: Request,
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
  const appt = await getAppointmentById(doctorId, appointmentId);
  if (!appt) {
    return apiError("Appointment not found", 404);
  }

  const consultationId = await getConsultationIdByAppointment(doctorId, appt.id);
  if (!consultationId) {
    return apiError("No prescription found. Please save consultation first.", 400);
  }

  const phone = appt.patientPhone || appt.mobileNumber;
  if (!phone) {
    return apiError("Patient does not have a phone number on file", 400);
  }

  // Generate secure prescription view token valid for 7 days
  const token = generateFileAccessToken("prescription", consultationId, 86400 * 7);
  const pdfUrl = `${APP_URL.replace(/\/+$/, "")}/api/prescriptions/${consultationId}?token=${token}`;

  const sendResult = await sendPrescriptionOnWhatsApp({
    patientPhone: phone,
    patientName: appt.patientName,
    pdfUrl,
    doctorName: user.name,
  });

  if (!sendResult.ok && !isWhatsAppConfigured()) {
    // If WhatsApp is not configured in dev, report friendly status with the generated link
    return apiOk({
      delivered: false,
      warning: "WhatsApp API is not configured on this environment (set WHATSAPP_ACCESS_TOKEN and WHATSAPP_PHONE_NUMBER_ID).",
      prescriptionUrl: pdfUrl,
      recipient: phone,
    });
  }

  if (!sendResult.ok) {
    return apiError(`WhatsApp delivery failed: ${sendResult.error}`, 502);
  }

  return apiOk({
    delivered: true,
    message: "Prescription sent to patient on WhatsApp",
    prescriptionUrl: pdfUrl,
    recipient: phone,
  });
}
