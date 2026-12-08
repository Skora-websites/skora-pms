import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { requireApiRole } from "@/lib/auth/guard";
import { redirectError } from "@/app/api/mobile/_helpers";
import { resolveCrudScope, can, getEntity } from "@/lib/crud/registry";
import { CrudError, listChanges } from "@/lib/crud/engine";

/**
 * `GET /api/v1/:entity/changes?since=<ISO>` — incremental pull for mobile
 * sync. Returns rows with `updatedAt > since` (scoped to the caller, capped
 * at 500) plus a cursor to store and pass back next time.
 */

export const dynamic = "force-dynamic";

const ALL_ROLES = ["admin", "manager", "doctor", "receptionist", "super_admin"];

export async function GET(request: NextRequest, context: { params: Promise<{ entity: string }> }) {
  try {
    const user = await requireApiRole(ALL_ROLES);
    if (user instanceof Response) return user;
    const { entity } = await context.params;
    const cfg = getEntity(entity);
    if (!cfg) return NextResponse.json({ error: "Not found" }, { status: 404 });
    if (!can(cfg, "list", user.role)) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }
    const ctx = await resolveCrudScope(user);
    const since = request.nextUrl.searchParams.get("since");
    if (!since) return NextResponse.json({ error: "`since` is required" }, { status: 400 });
    const result = await listChanges(cfg, ctx, since);
    return NextResponse.json({ data: result });
  } catch (err) {
    const redirect = redirectError(err);
    if (redirect) return redirect;
    if (err instanceof CrudError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("[api/v1/changes] unhandled:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
}
