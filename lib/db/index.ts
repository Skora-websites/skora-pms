import "server-only";

import { drizzle } from "drizzle-orm/mysql2";
import mysql from "mysql2/promise";
import { DB_POOL_CONNECTION_LIMIT, DB_POOL_QUEUE_LIMIT, DB_CONNECT_TIMEOUT_MS } from "@/lib/config";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as { _skoraDb?: ReturnType<typeof createClient> };

function createClient() {
  // Parse DATABASE_URL manually so we can apply SSL config conditionally.
  const dbUri = process.env.DATABASE_URL;
  if (!dbUri) {
    throw new Error(
      "DATABASE_URL is not set. Copy .env.example to .env and fill in your MySQL credentials."
    );
  }

  const connection = mysql.createPool({
    uri: dbUri,
    connectionLimit: DB_POOL_CONNECTION_LIMIT,
    // Cap the queue so a DB outage fails fast instead of unbounded memory growth.
    queueLimit: DB_POOL_QUEUE_LIMIT,
    namedPlaceholders: true,
    enableKeepAlive: true,
    keepAliveInitialDelay: 10_000,
    // Serialize/parse DATETIME as UTC deterministically (the process TZ must
    // never change what lands in the columns). Storage convention is UTC;
    // UIs render Asia/Kolkata 12-hour.
    timezone: "Z",
    // Enable SSL when DB_SSL=true (e.g. DigitalOcean managed MySQL,
    // AWS RDS, PlanetScale). Defaults to off for local dev.
    ssl:
      process.env.DB_SSL === "true"
        ? process.env.DB_SSL_CA
          ? { ca: process.env.DB_SSL_CA }
          : {}
        : undefined,
    // Ms before a connection attempt is considered dead.
    connectTimeout: DB_CONNECT_TIMEOUT_MS,
  });
  // The DB server's session clock runs on local IST while the driver writes
  // JS Dates as UTC — defaulted timestamps (CURRENT_TIMESTAMP) landed ~5.5 h
  // in the future and silently disabled every cutoff comparison (SOS TTL
  // expiry, escalation, feed TTL, claim release). Pin each connection's
  // session clock to UTC so NOW()/CURRENT_TIMESTAMP agree with stored values.
  connection.on("connection", (conn) => {
    conn.query("SET time_zone = '+00:00'");
  });
  return drizzle(connection, { schema, mode: "default" });
}

export const db = globalForDb._skoraDb ?? createClient();

if (process.env.NODE_ENV !== "production") globalForDb._skoraDb = db;

export { schema };
