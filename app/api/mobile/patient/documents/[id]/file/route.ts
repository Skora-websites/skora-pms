import fs from "node:fs/promises";
import { and, eq, isNull } from "drizzle-orm";

import { db } from "@/lib/db";
import { consultationPrescriptionUploads, users } from "@/lib/db/schema";
import { requireMobileUser, apiError } from "@/app/api/mobile/_helpers";
import { authorizeObject, denialResponse } from "@/lib/authz/http";
import { resolveWithinStorage } from "@/lib/utils/uploads";
import { decryptDocumentBytes, isEncryptedDocument } from "@/lib/files/encryption";
import { checkSignedUrlParams } from "@/lib/files/signed-url";
import { auditLog } from "@/lib/security/audit-log";
import type { CurrentUser } from "@/lib/auth/user";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/documents/[id]/file — authenticated medical
 * document download (specs/medical-document-security).
 *
 * Every byte is served only after MySQL-backed ownership validation:
 *  - Session path: the object layer decides (a patient reads strictly their
 *    own row; staff must hold practice/care scope over the OWNING patient —
 *    the same engine every record read uses). Out-of-scope ids answer the
 *    not-found-equivalent — they never disclose existence
 *    (specs/tenant-isolation).
 *  - Signed-URL path: the list route mints URLs ONLY for rows already
 *    scoped to the minting caller (its query is own-rows), so a valid MAC
 *    admits exactly that caller to exactly that own row; the user row is
 *    re-loaded live (a deactivated account cannot ride an unexpired URL)
 *    and the own-row equality re-checked.
 *
 * Every served or refused read is audited (phi_read / authz_denied).
 * Encryption at rest is transparent: `mdoc1:`-prefixed files are decrypted
 * here; legacy plaintext files pass through unchanged.
 */

const MIME_BY_EXT: Record<string, string> = {
  pdf: "application/pdf",
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
};

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  const documentId = Number(id);
  if (!Number.isInteger(documentId) || documentId <= 0) {
    return apiError("Document not found.", 404);
  }

  const url = new URL(request.url);
  const signed = url.searchParams.get("mac") !== null;

  // ── Identity: session OR a valid signed-URL admission ──────────────────
  let callerId: number;
  let sessionUser: CurrentUser | null = null;
  if (signed) {
    const check = checkSignedUrlParams(documentId, url.searchParams);
    if (!check.ok) {
      return apiError("Document link is invalid or expired.", 403);
    }
    const [userRow] = await db
      .select({ id: users.id, status: users.status })
      .from(users)
      .where(eq(users.id, check.callerId))
      .limit(1);
    if (!userRow || (userRow.status && userRow.status !== "active")) {
      return apiError("Document not found.", 404);
    }
    callerId = userRow.id;
  } else {
    const user = await requireMobileUser();
    if (user instanceof Response) return user;
    callerId = user.id;
    sessionUser = user;
  }

  // ── Ownership: MySQL-backed, before any byte is read ───────────────────
  const [row] = await db
    .select({
      id: consultationPrescriptionUploads.id,
      patientId: consultationPrescriptionUploads.patientId,
      filePath: consultationPrescriptionUploads.filePath,
      fileType: consultationPrescriptionUploads.fileType,
    })
    .from(consultationPrescriptionUploads)
    .where(
      and(eq(consultationPrescriptionUploads.id, documentId), isNull(consultationPrescriptionUploads.deletedAt))
    )
    .limit(1);

  const ownsRow = row
    ? signed
      ? // Signed: the mint-time list query already scoped the URL to this
        // caller's own row — re-prove it here against live data.
        row.patientId === callerId
      : sessionUser!.role === "patient"
        ? row.patientId === callerId
        : // Staff: the object layer's patient scope (practice scope, care
          // relationships) over the OWNING patient.
          (await authorizeObject(sessionUser!, "documents", "read", "patient", row.patientId)).ok
    : false;

  if (!row || !ownsRow) {
    await auditLog({
      userId: callerId,
      action: "authz_denied",
      metadata: { surface: "document-download", documentId, reason: row ? "ownership" : "not-found" },
    });
    return apiError("Document not found.", 404);
  }

  // ── Containment + decrypt ───────────────────────────────────────────────
  const resolved = resolveWithinStorage(row.filePath ?? "");
  if (!resolved) {
    return apiError("Document not found.", 404);
  }
  let bytes: Buffer;
  try {
    bytes = await fs.readFile(resolved);
  } catch {
    return apiError("Document not found.", 404);
  }
  if (isEncryptedDocument(bytes)) {
    try {
      bytes = decryptDocumentBytes(bytes);
    } catch {
      return apiError("Document could not be read.", 500);
    }
  }

  // ── Access log: every served read is recorded ──────────────────────────
  await auditLog({
    userId: callerId,
    action: "phi_read",
    metadata: { surface: "document-download", documentId, patientId: row.patientId },
  });

  const mime = MIME_BY_EXT[row.fileType ?? ""] ?? "application/octet-stream";
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": mime,
      "Content-Disposition": "inline",
      "Cache-Control": "private, no-store",
    },
  });
}
