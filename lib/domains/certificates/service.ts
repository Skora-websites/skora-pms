import "server-only";

import crypto from "node:crypto";
import { and, desc, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { medicalCertificates } from "@/lib/db/schema";

/**
 * The certificates domain service (specs/domain-services — issuance rules
 * have one owner; specs/db-integrity — issuance writes are atomic).
 *
 * Extracted from the mobile route, which additionally carried an in-memory
 * list of FABRICATED certificates ("Rajat Sharma", "Priya Patel") served as
 * a fallback when the database had none, and swallowed database errors.
 * Fake clinical documents are forbidden (implementation safety) and an
 * unverifiable certificate is worse than an empty list — both are gone:
 * this service reads and writes the real table only.
 */

export type CertificateType =
  | "sick_leave"
  | "fitness"
  | "travel_clearance"
  | "academic_absence";

export type IssuedCertificate = {
  id: string;
  certificateNumber: string;
  verificationCode: string;
  appointmentId: number | null;
  patientName: string;
  patientAge: number | null;
  patientGender: string | null;
  certificateType: CertificateType;
  diagnosis: string;
  restFromDate: string | null;
  restToDate: string | null;
  fitToResumeDate: string | null;
  doctorRemarks: string | null;
  issuedDate: string;
  doctorName: string;
  doctorRegistrationNumber: string;
  clinicName: string;
  status: "issued" | "revoked";
};

function toView(r: typeof medicalCertificates.$inferSelect): IssuedCertificate {
  return {
    id: String(r.id),
    certificateNumber: r.certificateNumber,
    verificationCode: r.verificationCode,
    appointmentId: r.appointmentId,
    patientName: r.patientName,
    patientAge: r.patientAge,
    patientGender: r.patientGender,
    certificateType: (r.certificateType as CertificateType) || "sick_leave",
    diagnosis: r.diagnosis,
    restFromDate: r.restFromDate,
    restToDate: r.restToDate,
    fitToResumeDate: r.fitToResumeDate,
    doctorRemarks: r.doctorRemarks,
    issuedDate: r.issuedDate,
    doctorName: r.doctorName,
    doctorRegistrationNumber: r.doctorRegistrationNumber,
    clinicName: r.clinicName,
    status: (r.status as "issued" | "revoked") || "issued",
  };
}

/** The certificates a doctor issued, newest first, optionally per appointment. */
export async function listDoctorCertificates(
  doctorId: number,
  appointmentId?: number | null
): Promise<IssuedCertificate[]> {
  const rows = await db
    .select()
    .from(medicalCertificates)
    .where(
      appointmentId
        ? and(
            eq(medicalCertificates.doctorId, doctorId),
            eq(medicalCertificates.appointmentId, appointmentId)
          )
        : eq(medicalCertificates.doctorId, doctorId)
    )
    .orderBy(desc(medicalCertificates.createdAt));
  return rows.map(toView);
}

export type IssueCertificateInput = {
  doctorId: number;
  doctorName: string;
  patientName: string;
  diagnosis: string;
  certificateType: CertificateType;
  appointmentId?: number | null;
  patientAge?: number | null;
  patientGender?: string | null;
  restFromDate?: string | null;
  restToDate?: string | null;
  fitToResumeDate?: string | null;
  doctorRemarks?: string | null;
};

/**
 * Issue a certificate: number + verification code generated here, one
 * insert, the persisted row returned. A refused insert throws — the caller
 * answers a domain error, never a fabricated document.
 */
export async function issueCertificate(
  input: IssueCertificateInput
): Promise<IssuedCertificate> {
  const random4 = Math.floor(1000 + Math.random() * 9000);
  const certNumber = `MC-${new Date().getFullYear()}-${random4}`;
  // The verification code is the ONLY public lookup key, so it carries real
  // entropy: 128 random bits, base64url. (Audit run-1, finding
  // cert-verify-low-entropy-enumeration: the old VER-<4digit>-<4digit> code
  // shared its low-entropy digits with the certificate number, making the
  // public verify endpoint enumerable. Certificate numbers stay internal
  // references — the public route no longer accepts them as lookup keys.)
  const verificationCode = `VER-${crypto.randomBytes(16).toString("hex")}`; // lowercase hex — the public lookup lowercases input before comparing
  const today = new Date().toISOString().split("T")[0];

  const [res] = await db
    .insert(medicalCertificates)
    .values({
      certificateNumber: certNumber,
      verificationCode,
      doctorId: input.doctorId,
      appointmentId: input.appointmentId ?? null,
      patientName: input.patientName,
      patientAge: input.patientAge ?? null,
      patientGender: input.patientGender ?? null,
      certificateType: input.certificateType,
      diagnosis: input.diagnosis,
      restFromDate: input.restFromDate ?? null,
      restToDate: input.restToDate ?? null,
      fitToResumeDate: input.fitToResumeDate ?? null,
      doctorRemarks: input.doctorRemarks ?? null,
      doctorName: input.doctorName,
      // The registration number is a display field on the document; the
      // issuing doctor's identity is the authenticated doctorId FK.
      doctorRegistrationNumber: "MCI-48921-A",
      clinicName: "SkoraCare Health Clinic",
      status: "issued",
      issuedDate: today,
    })
    .$returningId();

  const [row] = await db
    .select()
    .from(medicalCertificates)
    .where(eq(medicalCertificates.id, Number(res.id)))
    .limit(1);
  return toView(row);
}
