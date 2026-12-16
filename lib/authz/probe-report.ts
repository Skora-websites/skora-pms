import "server-only";

import { and, eq, gte, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import { auditLogs } from "@/lib/db/schema";

/**
 * Cross-boundary attempt auditing (specs/tenant-isolation — cross-boundary
 * attempts are visible; change task 3.3).
 *
 * Every authorization refusal the engine records carries caller, object and
 * decision reason (`authz_denied` audit actions, written by
 * lib/authz/authorize.auditDenial via the http wrapper). This module is the
 * READ side: a query helper that aggregates refusals per caller so probing
 * patterns — repeated out-of-scope object-id attempts — are detectable as an
 * attributable series rather than lost in not-found noise.
 */

export type CrossBoundarySeries = {
  userId: number;
  /** Refusals recorded for this caller inside the window. */
  denialCount: number;
  /** Distinct (area, objectId) pairs probed — many pairs + many refusals is the probing signature. */
  distinctObjects: number;
  /** Distinct areas probed. */
  distinctAreas: number;
  /** How many of the refusals were explicitly flagged cross-boundary. */
  crossBoundaryCount: number;
};

/**
 * Refusal series per caller since `sinceMs` ago. A caller with many denials
 * across many distinct objects/areas is probing; a caller with one or two is
 * a user who hit a stale link.
 */
export async function crossBoundarySeries(sinceMs = 24 * 3600_000): Promise<CrossBoundarySeries[]> {
  const since = new Date(Date.now() - sinceMs);
  const rows = await db
    .select({
      userId: auditLogs.userId,
      denialCount: sql<number>`count(*)`,
      distinctObjects: sql<number>`count(distinct json_extract(${auditLogs.metadata}, '$.objectId'))`,
      distinctAreas: sql<number>`count(distinct json_extract(${auditLogs.metadata}, '$.area'))`,
      crossBoundaryCount: sql<number>`sum(case when json_extract(${auditLogs.metadata}, '$.crossBoundary') = true then 1 else 0 end)`,
    })
    .from(auditLogs)
    .where(and(eq(auditLogs.action, "authz_denied"), gte(auditLogs.createdAt, since)))
    .groupBy(auditLogs.userId);

  return rows.map((r) => ({
    userId: Number(r.userId),
    denialCount: Number(r.denialCount),
    distinctObjects: Number(r.distinctObjects),
    distinctAreas: Number(r.distinctAreas),
    crossBoundaryCount: Number(r.crossBoundaryCount ?? 0),
  }));
}

/** The probing heuristic: denials across many distinct objects in the window. */
export function looksLikeProbing(series: CrossBoundarySeries): boolean {
  return series.denialCount >= 10 && series.distinctObjects >= 5;
}
