// Audit-log retention job (reevaluation Phase 3, DB-7 / migration 0044).
//
// Rotates `audit_logs` rows older than RETENTION_DAYS into
// `audit_logs_archive` (copy-then-delete — history is never destroyed).
// Default retention: 180 days. Dry-run by default; pass --apply to execute.
//
//   node scripts/rotate-audit-logs.mjs            # preview counts
//   node scripts/rotate-audit-logs.mjs --apply    # perform rotation
//
// Wire into the same cron that runs `app/api/cron/expire-sos` (see
// doc/planning/DEPLOY_AND_MOBILE_PLAN.md for the aaPanel cron pattern).
//
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const ROOT = `${fileURLToPath(new URL("..", import.meta.url))}/`;
const APPLY = process.argv.includes("--apply");
const RETENTION_DAYS = Number(process.env.AUDIT_RETENTION_DAYS ?? 180);

function readEnv() {
  return Object.fromEntries(
    readFileSync(`${ROOT}.env`, "utf8")
      .split("\n")
      .filter((l) => l && !l.startsWith("#"))
      .map((l) => {
        const i = l.indexOf("=");
        return [l.slice(0, i).trim(), l.slice(i + 1).trim().replace(/^"|"$/g, "")];
      })
  );
}

const env = readEnv();
if (!env.DATABASE_URL) {
  console.error("DATABASE_URL missing");
  process.exit(1);
}

const conn = await mysql.createConnection({ uri: env.DATABASE_URL });
const cutoff = new Date(Date.now() - RETENTION_DAYS * 24 * 3600 * 1000);

const [[{ n: stale }]] = await conn.query(
  "SELECT COUNT(*) n FROM audit_logs WHERE created_at < ?",
  [cutoff]
);

console.log(`retention: ${RETENTION_DAYS} days (AUDIT_RETENTION_DAYS)`);
console.log(`rows older than ${cutoff.toISOString()}: ${stale}`);

if (stale === 0) {
  console.log("nothing to rotate.");
} else if (!APPLY) {
  console.log("dry run — pass --apply to copy these rows into audit_logs_archive and remove them from audit_logs.");
} else {
  await conn.beginTransaction();
  try {
    // Copy-then-delete in one transaction: a crash leaves either both tables
    // untouched or the archive row present before the online delete.
    await conn.query(
      `INSERT INTO audit_logs_archive (user_id, action, ip_address, metadata, created_at, archived_at)
       SELECT user_id, action, ip_address, metadata, created_at, NOW()
       FROM audit_logs WHERE created_at < ?`,
      [cutoff]
    );
    const [del] = await conn.query("DELETE FROM audit_logs WHERE created_at < ?", [cutoff]);
    await conn.commit();
    console.log(`rotated ${del.affectedRows} audit_logs rows into audit_logs_archive.`);
  } catch (err) {
    await conn.rollback();
    console.error("rotation failed, rolled back:", err.message);
    process.exitCode = 1;
  }
}
await conn.end();
