import { NextRequest, NextResponse } from "next/server";
import { getSlotBoard } from "@/lib/queries/available-slots";
import { requireApiUser } from "@/lib/auth/guard";
import { db, schema } from "@/lib/db";
import { and, eq } from "drizzle-orm";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/patient/available-slots?doctor_id=N&date=YYYY-MM-DD
 *
 * Returns the doctor's slot board for a given date:
 *   - every 30-minute slot from the doctor's active schedule windows (or the
 *     default OPD times), each with an `available` flag — booked and past
 *     slots come back disabled so the UI can show them greyed out
 *   - past times are marked unavailable for today
 *   - holiday advisory is non-blocking
 *
 * The slot-building, the holiday advisory and the response shape all live in
 * `getAvailableSlots` (lib/queries/available-slots.ts) so the mobile mirror
 * (`app/api/mobile/patient/available-slots`) cannot drift from this route —
 * the same request must produce the same bookable slots on either client.
 * This handler keeps only the web's own guard, its validation and the bare
 * (non-enveloped) body the web client expects.
 */
export async function GET(request: NextRequest) {
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "schedule", "read");
  if (!gate.ok) return denialResponse(gate);

  const { searchParams } = request.nextUrl;
  const doctorId = Number(searchParams.get("doctor_id"));
  const date = searchParams.get("date") ?? "";

  if (!doctorId || !Number.isInteger(doctorId) || doctorId <= 0) {
    return NextResponse.json({ error: "Invalid doctor" }, { status: 400 });
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ error: "Invalid date" }, { status: 400 });
  }

  // The doctor must exist and be a doctor role.
  const [doctor] = await db
    .select({ id: schema.users.id })
    .from(schema.users)
    .where(and(eq(schema.users.role, "doctor"), eq(schema.users.id, doctorId)))
    .limit(1);
  if (!doctor) return NextResponse.json({ error: "Doctor not found" }, { status: 404 });

  return NextResponse.json(await getSlotBoard(doctorId, date));
}
