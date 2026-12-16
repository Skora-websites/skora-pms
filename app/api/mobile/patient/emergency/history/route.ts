import { getMySosHistoryPage } from "@/lib/dispatch/actions";
import { apiError, apiOk, redirectError, requireMobileUser } from "@/app/api/mobile/_helpers";
import { cursorMeta, parseCursorQuery } from "@/lib/api/pagination";
import { NextResponse } from "next/server";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/emergency/history — the patient's past SOS
 * requests and their outcomes (FR-018), keyset-cursor paginated
 * (`?cursor=` pages older requests; specs/api-platform pagination).
 *
 * Wraps the existing `getMySosHistoryPage` server action
 * (lib/dispatch/actions.ts) — the same action family
 * `app/patient/emergency/page.tsx` calls for its history list. It carries its
 * own private `requirePatient` guard, so the role check is NOT re-implemented
 * here: this route applies the existing patient API guard first and then
 * maps any `NEXT_REDIRECT` the action's guard throws to the JSON envelope.
 *
 * The action's own `patientId` scoping (its query filters on the session
 * user's id) is authoritative — the request cannot influence it.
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
    const { rows, hasMore } = await getMySosHistoryPage(cursor);
    const meta = cursorMeta(rows.length + (hasMore ? 1 : 0), 30, rows[rows.length - 1]);
    if (!cursor && !hasMore) return apiOk(rows); // exact historical shape
    return NextResponse.json({ data: rows, meta });
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    return apiError("Could not load emergency history", 500);
  }
}
