// Auth/artifact retention sweeper (reevaluation Phase 3, DB-6).
//
// Prunes expired ephemeral rows that have no lazy cleanup path:
//   - sessions            — rows idle past SESSION_IDLE_TIMEOUT are already
//                           dead-on-next-use (lib/auth/session.ts revokes
//                           them lazily); sweeping just removes the husk.
//   - registration_otps   — expired or consumed codes.
//   - password_reset_tokens — tokens older than 2 days (reset links expire).
//   - cache               — rows past their expiration unix-second.
//   - failed_jobs         — older than 30 days.
//
// Dry-run by default; pass --apply to execute. Nothing here touches user
// accounts, PHI or financial rows.
//
//   node scripts/prune-expired-auth.mjs           # preview counts
//   node scripts/prune-expired-auth.mjs --apply   # delete
//
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import mysql from "mysql2/promise";

const ROOT = `${fileURLToPath(new URL("..", import.meta.url))}/`;
const APPLY = process.argv.includes("--apply");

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

/** Keep in sync with lib/config.ts SESSION_IDLE_TIMEOUT (default 7 days). */
const SESSION_IDLE_TIMEOUT_S = Number(env.SESSION_IDLE_TIMEOUT ?? 60 * 60 * 24 * 7);

const conn = await mysql.createConnection({ uri: env.DATABASE_URL });

const jobs = [
  {
    name: "sessions (idle past timeout — already dead-on-next-use)",
    sql: "DELETE FROM sessions WHERE last_activity < ?",
    arg: Math.floor(Date.now() / 1000) - SESSION_IDLE_TIMEOUT_S - 3600, // 1h grace
  },
  {
    name: "registration_otps (expired)",
    sql: "DELETE FROM registration_otps WHERE expires_at < NOW()",
    arg: null,
  },
  {
    name: "password_reset_tokens (older than 2 days)",
    sql: "DELETE FROM password_reset_tokens WHERE created_at < NOW() - INTERVAL 2 DAY",
    arg: null,
  },
  {
    name: "cache (expired entries)",
    sql: "DELETE FROM cache WHERE expiration < ?",
    arg: Math.floor(Date.now() / 1000),
  },
  {
    name: "failed_jobs (older than 30 days)",
    sql: "DELETE FROM failed_jobs WHERE failed_at IS NOT NULL AND failed_at < NOW() - INTERVAL 30 DAY",
    arg: null,
  },
];

let total = 0;
for (const job of jobs) {
  try {
    const [rows] = await conn.query(
      job.sql.replace(/^DELETE FROM/i, "SELECT COUNT(*) AS n FROM"),
      job.arg
    );
    const n = Number(rows[0]?.n ?? 0);
    if (n === 0) {
      console.log(`✓ ${job.name}: 0 rows`);
      continue;
    }
    if (!APPLY) {
      console.log(`• ${job.name}: ${n} rows eligible (dry run)`);
      total += n;
      continue;
    }
    const [r] = await conn.query(job.sql, job.arg);
    console.log(`✓ ${job.name}: deleted ${r.affectedRows} rows`);
    total += r.affectedRows;
  } catch (err) {
    console.error(`✗ ${job.name}: ${err.message}`);
  }
}

if (!APPLY && total > 0) {
  console.log(`${total} rows eligible — pass --apply to delete.`);
}
await conn.end();
