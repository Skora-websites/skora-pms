import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { requireApiRole } from "@/lib/auth/guard";
import { isTrialExpired } from "@/lib/auth/trial";
import { csrfGuard, redirectError } from "@/app/api/mobile/_helpers";
import { authRateLimit } from "@/lib/security/rate-limit";
import { resolveCrudScope, can, getEntity } from "@/lib/crud/registry";
import { CrudError, createEntity, listEntity } from "@/lib/crud/engine";

/**
 * `GET|POST /api/v1/:entity` — the shared list/create surface for BOTH the
 * web app and the mobile app.
 *
 * Auth is the existing `skora_session` cookie (same as /api/mobile); the
 * registry decides which roles may perform which operation on which entity.
 * Any table not in the registry 404s — deny-by-default.
 */

export const dynamic = "force-dynamic";

const ALL_ROLES = ["admin", "manager", "doctor", "receptionist", "super_admin"];

/** Unwrap the actor or short-circuit with the guard's own Response. */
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
    return NextResponse.json({ error: "Subscription expired", }, { status: 403 });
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

export async function GET(request: NextRequest, context: { params: Promise<{ entity: string }> }) {
  try {
    const user = await actor();
    if (user instanceof Response) return user;
    const { entity } = await context.params;
    const cfg = getEntity(entity);
    if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!can(cfg, "list", user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const ctx = await resolveCrudScope(user);
    const params = Object.fromEntries(request.nextUrl.searchParams.entries());
    const result = await listEntity(cfg, entity, ctx, params);
    return NextResponse.json({ data: result });
  } catch (err) {
    const redirect = redirectError(err);
    return redirect ?? fail(err);
  }
}

export async function POST(request: NextRequest, context: { params: Promise<{ entity: string }> }) {
  try {
    const csrf = csrfGuard(request);
    if (csrf) return csrf;
    const user = await actor();
    if (user instanceof Response) return user;
    const { entity } = await context.params;
    const cfg = getEntity(entity);
    if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!can(cfg, "create", user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const ctx = await resolveCrudScope(user);
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return NextResponse.json({ error: "A JSON body is required" }, { status: 400 });
    }
    const row = await createEntity(cfg, entity, ctx, body as Record<string, unknown>);
    return NextResponse.json({ data: row }, { status: 201 });
  } catch (err) {
    const redirect = redirectError(err);
    return redirect ?? fail(err);
  }
}
