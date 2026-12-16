import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { medicalCertificates } from "@/lib/db/schema";
import { rateLimit } from "@/lib/security/rate-limit";
import { getClientIp } from "@/lib/security/ip";

export const runtime = "nodejs";

function maskPatientName(name: string): string {
  if (!name) return "";
  return name
    .trim()
    .split(/\s+/)
    .map((word) => {
      if (word.length <= 2) return word[0] + "*";
      return word[0] + "*".repeat(Math.max(1, word.length - 2)) + word[word.length - 1];
    })
    .join(" ");
}

/**
 * GET /api/public/certificates/[code] — public verification portal.
 *
 * Lookup key: the verification code ONLY (audit run-1, finding
 * cert-verify-low-entropy-enumeration). Codes are 128-bit random tokens as
 * of the audit fix; the low-entropy certificate number is an internal
 * reference and is deliberately NOT accepted here — accepting it made the
 * whole per-year certificate space (9,000 values) enumerable by an
 * unauthenticated caller.
 *
 * Response: verification-grade facts only — masked holder name, issuer,
 * dates and status. Clinical detail (diagnosis, age, gender, rest period,
 * remarks) is never disclosed through this endpoint: a verifier needs to
 * confirm authenticity, not read the chart.
 *
 * The rate limit keys on the same audited getClientIp() helper every other
 * public surface uses (TRUSTED_PROXY_HEADER-gated) — this route previously
 * read raw x-forwarded-for directly, making the bucket attacker-chosen
 * behind an appending proxy.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  const ip = await getClientIp();
  if (ip !== "unknown") {
    const { allowed } = await rateLimit(`cert-verify:${ip}`, 30, 60_000);
    if (!allowed) {
      return NextResponse.json(
        { ok: false, error: "Too many verification requests. Please try again shortly." },
        { status: 429 }
      );
    }
  }

  const { code } = await params;
  // Codes are stored lowercase hex; normalize input the same way so a
  // copied or hand-typed code matches regardless of letter case.
  const normalized = decodeURIComponent(code).trim().toLowerCase();

  try {
    const rows = await db
      .select({
        certificateNumber: medicalCertificates.certificateNumber,
        patientName: medicalCertificates.patientName,
        certificateType: medicalCertificates.certificateType,
        issuedDate: medicalCertificates.issuedDate,
        doctorName: medicalCertificates.doctorName,
        doctorRegistrationNumber: medicalCertificates.doctorRegistrationNumber,
        clinicName: medicalCertificates.clinicName,
        status: medicalCertificates.status,
      })
      .from(medicalCertificates)
      .where(eq(medicalCertificates.verificationCode, normalized))
      .limit(1);

    if (rows && rows.length > 0) {
      const c = rows[0];
      return NextResponse.json({
        ok: true,
        certificate: {
          certificateNumber: c.certificateNumber,
          patientName: maskPatientName(c.patientName),
          certificateType: c.certificateType,
          issuedDate: c.issuedDate,
          doctorName: c.doctorName,
          doctorRegistrationNumber: c.doctorRegistrationNumber,
          clinicName: c.clinicName,
          status: c.status || "issued",
          verifiedAt: new Date().toISOString(),
          isOfficial: true,
        },
      });
    }
  } catch {
    // Database unavailable — answer honestly instead of attesting to
    // fabricated records (audit run-1, finding
    // cert-verify-hardcoded-fallback-official): a miss or an outage must
    // never fall through to hard-coded "official" demo certificates.
    return NextResponse.json(
      { ok: false, error: "Verification is temporarily unavailable. Please try again shortly." },
      { status: 503 }
    );
  }

  return NextResponse.json(
    {
      ok: false,
      error: "Medical certificate not found or verification code is invalid.",
    },
    { status: 404 }
  );
}
