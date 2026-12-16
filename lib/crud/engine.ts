import "server-only";

import { and, asc, desc, eq, gt, like, or, sql, type SQL } from "drizzle-orm";
import { createInsertSchema, createUpdateSchema } from "drizzle-zod";

import type { ListQuery } from "@skoracare/api-contracts";
import { db } from "@/lib/db";

import { auditLog } from "@/lib/security/audit-log";
import { cacheGetList, cacheGetRow, cacheSetList, cacheSetRow, invalidateEntity } from "./cache";
import { publishChange } from "./events";
import type { CrudCtx, EntityConfig } from "./registry";

/**
 * The generic CRUD engine. One implementation serves every registered entity:
 * validation is auto-derived from the Drizzle table (drizzle-zod), row scoping
 * comes from the registry, caching/invalidation and change events are applied
 * uniformly, and every write is audited.
 *
 * Conflict resolution: last-write-wins by default (the last committed write is
 * the row's state). A client that needs protection against clobbering a
 * concurrent edit sends `expectedUpdatedAt` (ISO) on PUT — a mismatch returns
 * 409 with the current row so the client can merge and retry.
 */

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

export class CrudError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown
  ) {
    super(message);
  }
}

// Columns clients may never write directly — audit columns and identity.
const WRITE_STRIPPED = ["id", "createdAt", "updatedAt"];

// ── Validation (drizzle-zod, cached per entity) ─────────────────────────

/**
 * Minimal structural type for what the engine uses of a zod schema — keeps
 * drizzle-zod's deep generics out of the cache's type instantiation.
 */
type SchemaLike = {
  safeParse(data: unknown):
    | { success: true; data: unknown }
    | { success: false; error: { issues: { path: PropertyKey[]; message: string }[] } };
};

const schemaCache = new Map<string, { insert: SchemaLike; update: SchemaLike }>();

function schemasFor(entity: string, cfg: EntityConfig) {
  let hit = schemaCache.get(entity);
  if (!hit) {
    hit = {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      insert: createInsertSchema(cfg.table, cfg.overrides as any) as unknown as SchemaLike,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      update: createUpdateSchema(cfg.table, cfg.overrides as any) as unknown as SchemaLike,
    };
    schemaCache.set(entity, hit);
  }
  return hit;
}

/** JSON carries ISO strings; Drizzle timestamp columns expect Date objects. */
function coerceDates(cfg: EntityConfig, payload: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(payload)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const col = cfg.table[key] as any;
    if (
      typeof value === "string" &&
      col &&
      col.dataType === "date" &&
      !Number.isNaN(Date.parse(value))
    ) {
      out[key] = new Date(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

/**
 * Validate a write payload against the real table columns. Unknown fields are
 * rejected (not silently dropped) so client typos surface as 422s, not
 * mystery no-ops.
 */
function validatePayload(
  cfg: EntityConfig,
  entity: string,
  body: Row,
  mode: "insert" | "update"
): Row {
  const stripped: Row = {};
  for (const [key, value] of Object.entries(body)) {
    if (WRITE_STRIPPED.includes(key)) continue;
    if (key === "expectedUpdatedAt") continue;
    if (cfg.immutable?.includes(key)) {
      throw new CrudError(
        `"${key}" is managed by the app's own flows and cannot be written through the shared API`,
        422
      );
    }
    if (mode === "update" && !(key in cfg.table)) {
      throw new CrudError(`Unknown field "${key}"`, 422);
    }
    stripped[key] = value;
  }
  const coerced = coerceDates(cfg, stripped);
  const schema = schemasFor(entity, cfg)[mode];
  const parsed = schema.safeParse(mode === "update" ? stripped : coerced);
  if (!parsed.success) {
    throw new CrudError(
      "Validation failed",
      422,
      parsed.error.issues.map((i) => ({ path: i.path.map(String).join("."), message: i.message }))
    );
  }
  // For updates the parsed result may drop keys the table doesn't accept; use
  // the stripped keys directly (they were column-checked above) so partial
  // updates stay partial.
  return mode === "update" ? coerced : (parsed.data as Row);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function column(cfg: EntityConfig, key: string): any {
  const col = cfg.table[key];
  if (!col) throw new CrudError(`Unknown column "${key}" for filter/sort`, 400);
  return col;
}

function hasColumn(cfg: EntityConfig, key: string): boolean {
  return Boolean(cfg.table[key]);
}

/**
 * Columns that must never appear in a response (secrets). Applied to every
 * row the engine returns — list, get, changes and write read-backs — BEFORE
 * caching, so Redis never holds them either.
 */
function sanitize(cfg: EntityConfig, rows: Row[]): Row[] {
  if (!cfg.hidden?.length) return rows;
  return rows.map((row) => {
    const out = { ...row };
    for (const key of cfg.hidden!) delete out[key];
    return out;
  });
}

// ── READ ──────────────────────────────────────────────────────────────────

export async function listEntity(
  cfg: EntityConfig,
  entity: string,
  ctx: CrudCtx,
  query: ListQuery & Record<string, string | number | undefined>
): Promise<{ rows: Row[]; total: number; page: number; pageSize: number }> {
  const page = Math.max(1, Number(query.page ?? 1) || 1);
  const pageSize = Math.min(100, Math.max(1, Number(query.pageSize ?? 25) || 25));

  // Cache key covers every read parameter (order-independent hash).
  const hash = JSON.stringify(
    Object.entries(query)
      .filter(([, v]) => v !== undefined && v !== "")
      .sort(([a], [b]) => a.localeCompare(b))
  );
  const cached = await cacheGetList<{ rows: Row[]; total: number; page: number; pageSize: number }>(
    entity,
    hash
  );
  if (cached) return cached;

  const conditions: SQL[] = [];
  const scope = cfg.scope ? await cfg.scope(ctx) : [];
  conditions.push(...scope);

  if (query.q && cfg.searchColumns?.length) {
    // Escape LIKE wildcards (audit run-1 hardening): the generic /api/v1
    // surface accepts searches from any caller of the entity's tier, and an
    // unescaped "q=%" degenerates into a full-table scan per uncached query.
    // Backslash is MySQL's default LIKE escape char. Dashboard search
    // helpers (lib/queries/*) intentionally keep raw wildcard behavior —
    // they are authenticated and practice-scoped.
    const kw = `%${String(query.q).replace(/[\\%_]/g, "\\$&")}%`;
    const matches = cfg.searchColumns
      .filter((c) => hasColumn(cfg, c))
      .map((c) => like(column(cfg, c), kw)); // MySQL *_ci collations match case-insensitively
    if (matches.length) conditions.push(or(...matches)!);
  }

  // Exact-match filters on whitelisted columns only.
  const filterable = cfg.filterColumns ?? [];
  for (const [key, raw] of Object.entries(query)) {
    if (["page", "pageSize", "q", "sort", "order", "since"].includes(key)) continue;
    if (!filterable.includes(key) || raw === undefined || raw === "") continue;
    const col = column(cfg, key);
    // Numeric-looking values bind as numbers (ids, counts); strings pass through.
    const value = /^\d+$/.test(String(raw)) ? Number(raw) : String(raw);
    conditions.push(eq(col, value));
  }

  const sortKey = query.sort && (cfg.filterColumns ?? []).includes(query.sort)
    ? query.sort
    : cfg.defaultSort && hasColumn(cfg, cfg.defaultSort)
      ? cfg.defaultSort
      : "id";
  const orderBy = query.order === "desc" ? desc(column(cfg, sortKey)) : asc(column(cfg, sortKey));

  const where = conditions.length ? and(...conditions) : undefined;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db.select().from(cfg.table) as any)
    .where(where)
    .orderBy(orderBy)
    .limit(pageSize)
    .offset((page - 1) * pageSize);

  const countRows = await db
    .select({ total: sql<number>`count(*)` })
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    .from(cfg.table as any)
    .where(where);
  const total = Number(countRows[0]?.total ?? 0);

  const result = { rows: sanitize(cfg, rows), total, page, pageSize };
  await cacheSetList(entity, hash, result);
  return result;
}

export async function getEntity(
  cfg: EntityConfig,
  entity: string,
  ctx: CrudCtx,
  id: number
): Promise<Row> {
  const cached = await cacheGetRow<Row>(entity, id);
  if (cached) return cached;

  const conditions: SQL[] = [eq(cfg.table.id, id)];
  const scope = cfg.scope ? await cfg.scope(ctx) : [];
  conditions.push(...scope);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db.select().from(cfg.table) as any).where(and(...conditions)).limit(1);
  if (!rows.length) throw new CrudError("Not found", 404);
  const [clean] = sanitize(cfg, [rows[0] as Row]);
  await cacheSetRow(entity, id, clean);
  return clean;
}

// ── WRITE ─────────────────────────────────────────────────────────────────

async function assertFreshRow(
  cfg: EntityConfig,
  ctx: CrudCtx,
  id: number,
  expectedUpdatedAt: string | undefined
): Promise<Row> {
  const conditions: SQL[] = [eq(cfg.table.id, id)];
  const scope = cfg.scope ? await cfg.scope(ctx) : [];
  conditions.push(...scope);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db.select().from(cfg.table) as any).where(and(...conditions)).limit(1);
  if (!rows.length) throw new CrudError("Not found", 404);
  const row = rows[0] as Row;

  const expected = expectedUpdatedAt;
  if (expected && hasColumn(cfg, "updatedAt")) {
    const current = row.updatedAt ? new Date(row.updatedAt).toISOString() : null;
    if (current !== expected) {
      throw new CrudError("Conflict — the record was modified by someone else", 409, { current });
    }
  }
  return row;
}

export async function createEntity(
  cfg: EntityConfig,
  entity: string,
  ctx: CrudCtx,
  body: Row
): Promise<Row> {
  const payload = validatePayload(cfg, entity, body, "insert");
  // Many tables have plain nullable timestamp columns with no DB default —
  // stamp them here so optimistic-concurrency guards and the incremental
  // `changes` pull have a real value from the very first write.
  if (hasColumn(cfg, "createdAt")) payload.createdAt = new Date();
  if (hasColumn(cfg, "updatedAt")) payload.updatedAt = new Date();
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const inserted = await (db.insert(cfg.table) as any).values(payload).$returningId();
  const id = Number(inserted[0]?.id);
  const row = await getEntity(cfg, entity, ctx, id); // scoped read-back
  await invalidateEntity(entity, id);
  void auditLog({
    userId: ctx.user.id,
    action: "api_crud",
    metadata: { entity, op: "create", id },
  });
  await publishChange({ entity: entity as never, op: "create", id, at: new Date().toISOString() });
  return row;
}

export async function updateEntity(
  cfg: EntityConfig,
  entity: string,
  ctx: CrudCtx,
  id: number,
  body: Row
): Promise<Row> {
  await assertFreshRow(cfg, ctx, id, body.expectedUpdatedAt);
  const payload = validatePayload(cfg, entity, body, "update");
  if (Object.keys(payload).length === 0) throw new CrudError("Empty update", 400);

  if (hasColumn(cfg, "updatedAt")) payload.updatedAt = new Date();

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db.update(cfg.table) as any).set(payload).where(eq(cfg.table.id, id));
  const row = await getEntity(cfg, entity, ctx, id);
  await invalidateEntity(entity, id);
  void auditLog({
    userId: ctx.user.id,
    action: "api_crud",
    metadata: { entity, op: "update", id },
  });
  await publishChange({ entity: entity as never, op: "update", id, at: new Date().toISOString() });
  return row;
}

export async function deleteEntity(
  cfg: EntityConfig,
  entity: string,
  ctx: CrudCtx,
  id: number
): Promise<{ id: number }> {
  // Scope-checked existence check (a foreign row must 404, not 200).
  await getEntity(cfg, entity, ctx, id);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  await (db.delete(cfg.table) as any).where(eq(cfg.table.id, id));
  await invalidateEntity(entity, id);
  void auditLog({
    userId: ctx.user.id,
    action: "api_crud",
    metadata: { entity, op: "delete", id },
  });
  await publishChange({ entity: entity as never, op: "delete", id, at: new Date().toISOString() });
  return { id };
}

// ── INCREMENTAL SYNC ──────────────────────────────────────────────────────

/**
 * Rows updated strictly after `since`, oldest first, capped at 500 per pull.
 * Requires an `updatedAt` column — entities without one are not syncable and
 * the route rejects them with a 400 (clients full-list those instead).
 * Deletes propagate implicitly: clients diff the returned id set against
 * their local copy (the write event on SSE/push also announces deletes).
 */
export async function listChanges(
  cfg: EntityConfig,
  ctx: CrudCtx,
  since: string
): Promise<{ rows: Row[]; nextCursor: string }> {
  if (!hasColumn(cfg, "updatedAt")) {
    throw new CrudError("This entity does not support incremental sync", 400);
  }
  const sinceDate = new Date(since);
  if (Number.isNaN(sinceDate.getTime())) throw new CrudError("Invalid `since` timestamp", 400);

  const conditions: SQL[] = [gt(cfg.table.updatedAt, sinceDate)];
  const scope = cfg.scope ? await cfg.scope(ctx) : [];
  conditions.push(...scope);

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const rows = await (db.select().from(cfg.table) as any)
    .where(and(...conditions))
    .orderBy(asc(cfg.table.updatedAt))
    .limit(500);

  const clean = sanitize(cfg, rows as Row[]);

  const last = rows[rows.length - 1] as Row | undefined;
  const nextCursor = last?.updatedAt ? new Date(last.updatedAt).toISOString() : since;
  return { rows: clean, nextCursor };
}
