import { NextRequest } from "next/server";
import fs from "node:fs/promises";
import path from "node:path";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { transactions } from "@/lib/db/schema";
import { requireApiUser } from "@/lib/auth/guard";
import { resolvePracticeDoctorId } from "@/lib/auth/user";
import { resolveWithinStorage } from "@/lib/utils/uploads";
import { audit } from "@/lib/security/audit-log";
import { getBusinessScope } from "@/lib/auth/scope";
import { authorizeObject, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

const CONTENT_TYPES: Record<string, string> = {
  ".pdf": "application/pdf",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
};

/**
 * Serve a transaction attachment (receipt/invoice).
 *
 * Authenticated + ownership-scoped: only the owning doctor (or their
 * receptionist/admin) can download the file. Files live outside public/.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  // Module permission matches the /doctor/income-expense page (audit F-01);
  // admin tier keeps its business-scope branch, owner bypasses.
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const isAdminTier = user.role === "admin" || user.role === "manager";
  const allowedUserIds = isAdminTier
    ? (await getBusinessScope()).doctorIds
    : [resolvePracticeDoctorId(user)];

  const { id } = await params;
  const txId = Number(id);
  if (!Number.isInteger(txId)) return new Response("Not found", { status: 404 });

  // The decision function gates the download: role floor (financial module
  // for staff, owner bypass) + object scope — another practice's ledger
  // attachment answers the 404-equivalent (specs/object-access).
  const gate = await authorizeObject(user, "ledger", "read", "document", txId);
  if (!gate.ok) return denialResponse(gate);

  const [tx] = await db
    .select({ filePath: transactions.filePath, userId: transactions.userId })
    .from(transactions)
    .where(eq(transactions.id, txId));

  if (!tx?.filePath) return new Response("Not found", { status: 404 });

  // Ownership check: the transaction must belong to an in-scope doctor.
  if (!allowedUserIds.includes(tx.userId)) return new Response("Forbidden", { status: 403 });

  const ext = path.extname(tx.filePath).toLowerCase();
  const contentType = CONTENT_TYPES[ext];
  if (!contentType) return new Response("Unsupported file", { status: 415 });

  // Defend against path traversal: only serve files within the uploads directory.
  const resolved = resolveWithinStorage(tx.filePath);
  if (!resolved) {
    return new Response("Forbidden", { status: 403 });
  }

  try {
    const bytes = await fs.readFile(resolved);
    void audit.fileUploaded(user.id, { txId, action: "download" });
    return new Response(bytes, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `inline; filename="attachment${ext}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}