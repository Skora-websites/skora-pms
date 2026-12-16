import "server-only";

/**
 * Audit-log helpers for sensitive operations.
 *
 * Logs are written to the `audit_logs` table (created by migration).
 * A failed insert is never silent: it is logged loudly AND parked in
 * `storage/audit-fallback.jsonl` (fail-durable, remediation S4) so a DB
 * outage cannot silently eat the audit trail.
 *
 * In production, consider also streaming to a separate log sink
 * (e.g. CloudWatch, Papertrail) for tamper-evident storage.
 *
 * Usage:
 *   import { auditLog } from "@/lib/security/audit-log";
 *   await auditLog({ userId: 1, action: "login", metadata: { ip: "..." } });
 */

import { appendFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { db, schema } from "@/lib/db";
import { getClientIp } from "@/lib/security/ip";

// ── Types ───────────────────────────────────────────────────────────

export type AuditAction =
  | "caregiver_grant_updated"
  | "caregiver_grant_revoked"
  | "share_grant_requested"
  | "share_grant_consented"
  | "share_grant_revoked"
  | "authz_denied"
  | "authz_grant_used"
  | "reauth_succeeded"
  | "reauth_failed"
  | "login"
  | "login_failed"
  | "logout"
  | "signup"
  | "password_change"
  | "consent_given"
  | "consent_revoked"
  | "bill_created"
  | "bill_paid"
  | "transaction_created"
  | "transaction_updated"
  | "transaction_deleted"
  | "transaction_status_changed"
  | "category_created"
  | "category_updated"
  | "category_deleted"
  | "pdf_downloaded"
  | "appointment_created"
  | "appointment_updated"
  | "appointment_cancelled"
  | "consultation_saved"
  | "patient_created"
  | "patient_updated"
  | "patient_deleted"
  | "role_changed"
  | "settings_updated"
  | "support_ticket_created"
  | "file_uploaded"
  /**
   * A read of a protected health record (audit R3).
   *
   * Writes had always been logged; reads of PHI were not, so "who saw this
   * patient's prescription" was unanswerable. Recorded on the routes that
   * serve prescriptions, consultation notes, patient photos and lab reports.
   */
  | "phi_read"
  | "prescription_viewed"
  | "demo_booked"
  | "business_registration_submitted"
  | "api_crud"
  | "sos_triggered"
  | "sos_accepted"
  | "sos_declined"
  | "sos_completed"
  | "sos_cancelled"
  | "sos_masked_call"
  | "duty_mode_changed"
  | "follow_up_status_changed"
  | "follow_up_reminder_created"
  | "follow_up_reminder_status_changed";

export interface AuditLogEntry {
  userId?: number | null;
  action: AuditAction;
  /** Free-form JSON metadata (IP, user-agent, record IDs, etc.). */
  metadata?: Record<string, unknown>;
}

// ── Logger ──────────────────────────────────────────────────────────

/**
 * Persist an audit-log entry to the database.
 *
 * Errors are logged and never re-thrown: callers use `void audit.x(...)`, so a
 * throwing audit write would take down the operation it was recording. But the
 * failure MUST be visible — this used to swallow everything ("Table may not
 * exist yet"), which made a broken audit trail indistinguishable from a working
 * one. That is how a false-pass verification slipped through: an audit helper
 * called outside a request context wrote nothing and reported nothing.
 *
 * `getClientIp()` needs a request context, so it degrades independently: an
 * unavailable IP yields `null` (the column is nullable) rather than losing the
 * whole audit row.
 */
export async function auditLog(entry: AuditLogEntry): Promise<void> {
  let ipAddress: string | null = null;
  try {
    ipAddress = await getClientIp();
  } catch {
    ipAddress = null;
  }

  try {
    await db.insert(schema.auditLogs).values({
      userId: entry.userId ?? null,
      action: entry.action,
      ipAddress,
      metadata: entry.metadata ?? null,
      createdAt: new Date(),
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(
      `[audit] FAILED to write ${entry.action} for user ${entry.userId ?? "unknown"}:`,
      reason
    );
    // Fail-durable (S4): park the entry on disk so the trail survives the
    // DB outage that ate it. Never throws — a fallback failure must not
    // turn into an unhandled rejection on a `void audit.x(...)` caller.
    try {
      const file = path.resolve(process.cwd(), "storage", "audit-fallback.jsonl");
      await mkdir(path.dirname(file), { recursive: true });
      const row = {
        failedAt: new Date().toISOString(),
        reason,
        userId: entry.userId ?? null,
        action: entry.action,
        ipAddress,
        metadata: entry.metadata ?? null,
      };
      await appendFile(file, `${JSON.stringify(row)}\n`, "utf8");
    } catch (fallbackErr) {
      console.error(
        "[audit] fallback file write ALSO failed — audit entry lost for",
        entry.action,
        fallbackErr instanceof Error ? fallbackErr.message : fallbackErr
      );
    }
  }
}

// ── Convenience helpers ─────────────────────────────────────────────

export const audit = {
  login: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "login", metadata }),

  loginFailed: (metadata?: Record<string, unknown>) =>
    auditLog({ action: "login_failed", metadata }),

  logout: (userId: number) =>
    auditLog({ userId, action: "logout" }),

  signup: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "signup", metadata }),

  passwordChange: (userId: number) =>
    auditLog({ userId, action: "password_change" }),

  consentGiven: (metadata?: Record<string, unknown>) =>
    auditLog({ action: "consent_given", metadata }),

  consentRevoked: (metadata?: Record<string, unknown>) =>
    auditLog({ action: "consent_revoked", metadata }),

  billCreated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "bill_created", metadata }),

  transactionCreated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "transaction_created", metadata }),

  transactionUpdated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "transaction_updated", metadata }),

  transactionDeleted: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "transaction_deleted", metadata }),

  transactionStatusChanged: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "transaction_status_changed", metadata }),

  categoryCreated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "category_created", metadata }),

  categoryUpdated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "category_updated", metadata }),

  categoryDeleted: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "category_deleted", metadata }),

  pdfDownloaded: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "pdf_downloaded", metadata }),

  appointmentCreated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "appointment_created", metadata }),

  appointmentUpdated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "appointment_updated", metadata }),

  appointmentCancelled: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "appointment_cancelled", metadata }),

  /**
   * A consultation record was written (symptoms, diagnosis, medications,
   * follow-up). Kept distinct from `appointment_updated`: this is the clinical
   * record itself, and it carries the PHI that most needs an audit trail.
   */
  consultationSaved: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "consultation_saved", metadata }),

  /** A consultation's follow-up status moved through the workflow. */
  followUpStatusChanged: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "follow_up_status_changed", metadata }),

  fileUploaded: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "file_uploaded", metadata }),

  /**
   * Record a PHI read (audit R3).
   *
   * `resource` names the kind of record ("prescription", "consultation",
   * "test_report", "patient_photo") and `resourceId` the row. Kept terse so
   * the metadata stays greppable and the column does not fill with prose.
   */
  phiRead: (userId: number, resource: string, resourceId?: number | string | null) =>
    auditLog({
      userId,
      action: "phi_read",
      metadata: { resource, resourceId: resourceId ?? null },
    }),

  supportTicketCreated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "support_ticket_created", metadata }),

  patientCreated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "patient_created", metadata }),

  patientUpdated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "patient_updated", metadata }),

  patientDeleted: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "patient_deleted", metadata }),

  roleChanged: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "role_changed", metadata }),


  prescriptionViewed: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "prescription_viewed", metadata }),

  settingsUpdated: (userId: number, metadata?: Record<string, unknown>) =>
    auditLog({ userId, action: "settings_updated", metadata }),
};