import { getMySosCaseHistoryPage } from "@/lib/dispatch/actions";
import {
  apiError,
  apiOk,
  redirectError,
  requireMobileUser,
} from "@/app/api/mobile/_helpers";
import { cursorMeta, parseCursorQuery } from "@/lib/api/pagination";
import { NextResponse } from "next/server";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/doctor/emergency/history — the doctor's past SOS cases
 * (FR-025), keyset-cursor paginated (`?cursor=` pages older cases;
 * specs/api-platform pagination).
 *
 * Doctor-only area: `/doctor/emergency` is in `DOCTOR_ONLY_PATHS`
 * (lib/auth/permissions.ts:58). Guarded with the existing
 * `requireApiDoctorOnly`, which rejects every role that is not `doctor` — so
 * a receptionist is never resolved to a linked practice owner here (the
 * audience the audit-H12 comment in lib/dispatch/actions.ts:70 warns about).
 *
 * Wraps the existing `getMySosCaseHistoryPage` server action — the same
 * action family `app/doctor/emergency/page.tsx` calls. Its own private
 * `requireDoctor` guard and `resolveDoctorId` scoping are authoritative, so
 * neither is re-implemented; any `NEXT_REDIRECT` it throws is mapped to the
 * JSON envelope. Active cases come from the existing read
 * `GET /api/doctor/sos/status`, not from this route.
 */
export async function GET(request: Request) {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "sos", "list");
  if (!gate.ok) return denialResponse(gate);

  let cursor: number | undefined;
  try {
    cursor = parseCursorQuery(request)?.id;
  } catch {
    return apiError("Invalid cursor.", 400);
  }

  try {
    const { rows, hasMore } = await getMySosCaseHistoryPage(cursor);
    const meta = cursorMeta(rows.length + (hasMore ? 1 : 0), 20, rows[rows.length - 1]);
    if (!cursor && !hasMore) return apiOk(rows); // exact historical shape
    return NextResponse.json({ data: rows, meta });
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    return apiError("Could not load case history", 500);
  }
}
