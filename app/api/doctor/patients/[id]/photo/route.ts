import fs from "node:fs/promises";
import path from "node:path";
import { requireApiUser } from "@/lib/auth/guard";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import { ensurePatientOfDoctor } from "@/lib/auth/ownership";
import { resolveWithinStorage } from "@/lib/utils/uploads";
import { audit } from "@/lib/security/audit-log";
import { getPatientPhotoPath } from "@/lib/queries/doctor";
import { authorizeFloor, authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

const CONTENT_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  // Module permission matches the /doctor/patients page (`registrations`,
  // audit F-01) — the roster and its photos share one module.
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "patients", "read");
  if (!gate.ok) return denialResponse(gate);

  const { id } = await params;
  const patientId = Number(id);
  if (!Number.isInteger(patientId) || patientId <= 0) {
    return new Response("Bad request", { status: 400 });
  }

  // The decision function resolves the patient object's scope before any
  // photo byte is read (specs/object-access — downloads resolve ownership).
  const objGate = await authorizeObject(user, "patients", "read", "patient", patientId);
  if (!objGate.ok) return denialResponse(objGate);

  const doctorId = resolvePracticeDoctorId(user);
  const owned = await ensurePatientOfDoctor(doctorId, patientId);
  if (!owned) return new Response("Not found", { status: 404 });

  const photoPath = await getPatientPhotoPath(patientId);
  if (!photoPath) return new Response("Not found", { status: 404 });

  // Defend against path traversal: only serve files within PHOTO_DIR
  const ext = path.extname(photoPath).toLowerCase();
  const contentType = CONTENT_TYPES[ext];
  if (!contentType) return new Response("Unsupported file", { status: 415 });

  const filePath = resolveWithinStorage(photoPath);
  if (!filePath) return new Response("Forbidden", { status: 403 });
  try {
    const bytes = await fs.readFile(filePath);
    // PHI read trail (audit R3) — a patient photo is identifying health data.
    void audit.phiRead(user.id, "patient_photo", patientId);
    return new Response(bytes, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
