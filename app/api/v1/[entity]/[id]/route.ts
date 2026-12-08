import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { requireApiRole } from "@/lib/auth/guard";
import { isTrialExpired } from "@/lib/auth/trial";
import { csrfGuard, redirectError } from "@/app/api/mobile/_helpers";
import { authRateLimit } from "@/lib/security/rate-limit";
import { resolveCrudScope, can, getEntity as getEntityConfig } from "@/lib/crud/registry";
import { CrudError, deleteEntity, getEntity, updateEntity } from "@/lib/crud/engine";

/**
 * `GET|PUT|DELETE /api/v1/:entity/:id` — the shared read/update/delete
 * surface for BOTH clients. Same auth, scoping and audit rules as the
 * collection route.
 */

export const dynamic = "force-dynamic";

const ALL_ROLES = ["admin", "manager", "doctor", "receptionist", "super_admin"];

async function actor() {
  const user = await requireApiRole(ALL_ROLES);
  if (user instanceof Response) return user;
  const { allowed, retryAfterMs } = await authRateLimit.mobileApi(user.id);
  if (!allowed) {
    return NextResponse.json(
      { error: "Too many requests — slow down and retry shortly." },
      { status: 429, headers: { "Retry-After": String(Math.max(1, Math.ceil(retryAfterMs / 1000))) } }
    );
  }
  if (user.role !== "super_admin" && isTrialExpired(user)) {
    return NextResponse.json({ error: "Subscription expired" }, { status: 403 });
  }
  return user;
}

function fail(err: unknown) {
  if (err instanceof CrudError) {
    return NextResponse.json(
      { error: err.message, ...(err.details ? { details: err.details } : {}) },
      { status: err.status }
    );
  }
  console.error("[api/v1] unhandled:", err);
  return NextResponse.json({ error: "Internal error" }, { status: 500 });
}

function parseId(raw: string): number {
  const id = Number(raw);
  if (!Number.isInteger(id) || id <= 0) throw new CrudError("Invalid id", 400);
  return id;
}

export async function GET(request: NextRequest, context: { params: Promise<{ entity: string; id: string }> }) {
  try {
    const user = await actor();
    if (user instanceof Response) return user;
    const { entity, id } = await context.params;
    const cfg = getEntityConfig(entity);
    if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!can(cfg, "get", user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const ctx = await resolveCrudScope(user);
    const row = await getEntity(cfg, entity, ctx, parseId(id));
    return NextResponse.json({ data: row });
  } catch (err) {
    const redirect = redirectError(err);
    return redirect ?? fail(err);
  }
}

export async function PUT(request: NextRequest, context: { params: Promise<{ entity: string; id: string }> }) {
  return patch(request, context);
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ entity: string; id: string }> }) {
  return patch(request, context);
}

async function patch(request: NextRequest, context: { params: Promise<{ entity: string; id: string }> }) {
  try {
    const csrf = csrfGuard(request);
    if (csrf) return csrf;
    const user = await actor();
    if (user instanceof Response) return user;
    const { entity, id } = await context.params;
    const cfg = getEntityConfig(entity);
    if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!can(cfg, "update", user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const ctx = await resolveCrudScope(user);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "A JSON body is required" }, { status: 400 });
    }
    const row = await updateEntity(cfg, entity, ctx, parseId(id), body as Record<string, unknown>);
    return NextResponse.json({ data: row });
  } catch (err) {
    const redirect = redirectError(err);
    return redirect ?? fail(err);
  }
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ entity: string; id: string }> }) {
  try {
    const csrf = csrfGuard(request);
    if (csrf) return csrf;
    const user = await actor();
    if (user instanceof Response) return user;
    const { entity, id } = await context.params;
    const cfg = getEntityConfig(entity);
    if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!can(cfg, "delete", user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const ctx = await resolveCrudScope(user);
    const result = await deleteEntity(cfg, entity, ctx, parseId(id));
    return NextResponse.json({ data: result });
  } catch (err) {
    const redirect = redirectError(err);
    return redirect ?? fail(err);
  }
}
