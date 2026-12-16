import { NextRequest } from "next/server";
import { requireApiUser } from "@/lib/auth/guard";
import { apiOk, apiError } from "@/app/api/mobile/_helpers";
import {
  issueCertificate,
  listDoctorCertificates,
  type CertificateType,
} from "@/lib/domains/certificates/service";

import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

export type { CertificateType };

/**
 * GET /api/mobile/doctor/certificates — the certificates the caller issued
 * (optionally `?appointmentId=`), read from the medical_certificates table
 * through the certificates domain service. Empty list means no certificates
 * — the fabricated in-memory fallback this route used to serve is gone
 * (specs/domain-services; implementation safety: no fake clinical data).
 */
export async function GET(req: NextRequest) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "certificates", "list");
  if (!gate.ok) return denialResponse(gate);

  const { searchParams } = req.nextUrl;
  const apptIdParam = searchParams.get("appointmentId");
  const apptId = apptIdParam ? Number(apptIdParam) : null;

  const certificates = await listDoctorCertificates(user.id, apptId);
  return apiOk({ certificates });
}

/**
 * POST /api/mobile/doctor/certificates — issue a certificate through the
 * certificates domain service (issuance rules + number/code generation in
 * one owner). A refused insert surfaces as a 500, never a fabricated
 * "issued" document.
 */
export async function POST(req: NextRequest) {
  // Certificates are CLINICAL content (specs/sensitive-operations): issuing
  // is a doctor-granted authority — admin/manager tiers read (GET) but never
  // issue. The matrix marks this area clinical for exactly this rule.
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "certificates", "create");
  if (!gate.ok) return denialResponse(gate);

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return apiError("Invalid JSON body", 400);
  }

  const patientName = String(body.patientName || "").trim();
  const diagnosis = String(body.diagnosis || "").trim();
  const certificateType = (body.certificateType || "sick_leave") as CertificateType;

  if (!patientName) return apiError("Patient name is required", 400);
  if (!diagnosis) return apiError("Diagnosis / Clinical condition is required", 400);

  try {
    const certificate = await issueCertificate({
      doctorId: user.id,
      doctorName: user.name ? `Dr. ${user.name}` : "Dr. Attending Physician",
      patientName,
      diagnosis,
      certificateType,
      appointmentId: body.appointmentId ? Number(body.appointmentId) : null,
      patientAge: body.patientAge ? Number(body.patientAge) : null,
      patientGender: body.patientGender ? String(body.patientGender).trim() : null,
      restFromDate: body.restFromDate ? String(body.restFromDate).trim() : null,
      restToDate: body.restToDate ? String(body.restToDate).trim() : null,
      fitToResumeDate: body.fitToResumeDate ? String(body.fitToResumeDate).trim() : null,
      doctorRemarks: body.doctorRemarks ? String(body.doctorRemarks).trim() : null,
    });
    return apiOk({ certificate });
  } catch {
    return apiError("Could not issue the certificate. Please retry.", 500);
  }
}
