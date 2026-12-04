import { requirePatientActor, apiOk } from "@/app/api/mobile/_helpers";
import { defaultSosSettings } from "@/lib/dispatch/settings";

export const runtime = "nodejs";

/**
 * GET /api/mobile/patient/sos/pricing — the live SOS fare basis for the
 * confirmation sheet. Pre-dispatch there is no accepting doctor yet, so the
 * platform defaults apply (env `SOS_FARE_*`, or the owner's sos_settings
 * once dispatch resolves a clinic — the final bill uses the accepting
 * doctor's business settings). The client renders these numbers instead of
 * hardcoded mock prices.
 */
export async function GET() {
  const user = await requirePatientActor();
  if (user instanceof Response) return user;

  const s = defaultSosSettings();
  return apiOk({
    baseFare: s.baseFare,
    perKm: s.perKm,
    minFare: s.minFare,
    surgeActive: s.surgeActive,
    surgeMultiplier: s.surgeMultiplier,
  });
}
