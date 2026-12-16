import { getPatientBills } from "@/lib/queries/patient";
import { withApi, requireMobileUser } from "@/app/api/mobile/_helpers";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/bills — the patient's receipts.
 *
 * Wraps `getPatientBills` (lib/queries/patient.ts:8), the helper
 * `app/patient/bills/page.tsx:12` reads. Soft-deleted bills are excluded by
 * the helper itself (`isNull(deletedAt)`).
 */
export const GET = withApi(async () => {
  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "billing", "list");
  if (!gate.ok) return denialResponse(gate);

  const bills = await getPatientBills(user.id);
  return { data: bills };
});
