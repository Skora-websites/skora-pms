/**
 * Ola Maps Directions → OSRM-shaped route payload.
 *
 * The mobile app's routing client (skora-mobile `src/osrm-routing.ts`) parses
 * the OSRM wire shape (`code`, `routes[].geometry` encoded polyline,
 * `routes[].legs[].steps[]` with `maneuver.{type,modifier,location}`). This
 * module maps Ola Maps' native response onto that shape so the provider
 * contract lives in exactly one place — a provider swap is backend-only.
 *
 * Ola field names (from tests/fixtures/olamaps-directions-bengaluru.json):
 *   top:    status ("SUCCESS") | geocoded_waypoints | routes[] | source_from
 *   route:  summary | legs | overview_polyline (Google-encoded) | bounds |
 *           warnings            — NO top-level distance/duration: sum the legs
 *   leg:    steps | distance (m) | duration (s) | start_location | end_location |
 *           start_address | end_address
 *   step:   instructions | distance (m) | duration (s) | maneuver
 *           ("depart" | "arrive" | "continue" | "turn-left" | "turn-right" |
 *            "turn-slight-right" | "u-turn" | …) | start_location {lat,lng} |
 *           end_location {lat,lng} | bearing_before | bearing_after
 *
 * Request-side note: Ola enforces the credential's Allowed Domains against
 * the request's Origin header — a server-side call carries none and is
 * rejected (403 "Domain  is not allowed."). The route handler therefore sends
 * Origin: OLAMAPS_ALLOWED_ORIGIN on every forwarded call.
 *
 * Steps carry an extra `instructions` field (Ola's human turn text, e.g.
 * "Turn left onto Kasturba Road"); the mobile client prefers it over the
 * maneuver-type synthesis. Steps without a maneuver location are skipped —
 * the same defensive rule the mobile decoder applies.
 */

import { OLAMAPS_API_KEY, OLAMAPS_CLIENT_ID, OLAMAPS_CLIENT_SECRET, OLAMAPS_TIMEOUT_MS } from "@/lib/config";

// ── Auth: OAuth 2.0 client credentials with a cached token ───────────────
// Ola's token endpoint returns an access_token with NO expires_in — cache
// conservatively (30 min) and force-refresh once on a 401 from the API.
const TOKEN_TTL_MS = 30 * 60_000;
let cachedToken: { value: string; expiresAt: number } | null = null;

/**
 * A valid Ola access token, or null when no OAuth credentials are configured.
 * `force` bypasses (and rewrites) the cache — used for the 401 retry.
 */
export async function getOlaAccessToken(force = false): Promise<string | null> {
  const clientId = OLAMAPS_CLIENT_ID;
  const clientSecret = OLAMAPS_CLIENT_SECRET;
  if (!clientId || !clientSecret) return null;
  if (!force && cachedToken && Date.now() < cachedToken.expiresAt) return cachedToken.value;
  const body = new URLSearchParams({
    grant_type: "client_credentials",
    scope: "openid",
    client_id: clientId,
    client_secret: clientSecret,
  });
  const res = await fetch("https://api.olamaps.io/auth/v1/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
    signal: AbortSignal.timeout(OLAMAPS_TIMEOUT_MS),
  });
  if (!res.ok) return null;
  const json = (await res.json()) as { access_token?: unknown };
  if (typeof json.access_token !== "string" || !json.access_token) return null;
  cachedToken = { value: json.access_token, expiresAt: Date.now() + TOKEN_TTL_MS };
  return cachedToken.value;
}

/** Which auth mode the handler should use, given what is configured. */
export function olaAuthMode(): "oauth" | "api-key" | "none" {
  if (OLAMAPS_CLIENT_ID && OLAMAPS_CLIENT_SECRET) return "oauth";
  if (OLAMAPS_API_KEY) return "api-key";
  return "none";
}

export type OsrmStep = {
  maneuver: {
    type: string;
    modifier?: string;
    /** [lng, lat] — OSRM order. */
    location: [number, number];
  };
  name: string;
  distance: number;
  duration: number;
  /** Ola's human turn instruction, e.g. "Turn left onto Kasturba Road". */
  instructions: string;
};

export type OsrmShaped = {
  code: string;
  routes: {
    geometry: string;
    legs: {
      steps: OsrmStep[];
      distance: number;
      duration: number;
    }[];
    distance: number;
    duration: number;
  }[];
};

/** Ola maneuver → OSRM {type, modifier}. Unknown values degrade to "continue". */
export function mapManeuver(maneuver: string): { type: string; modifier?: string } {
  if (maneuver === "depart") return { type: "depart" };
  if (maneuver === "arrive") return { type: "arrive" };
  if (maneuver === "continue") return { type: "continue" };
  if (maneuver === "merge") return { type: "merge" };
  if (maneuver === "roundabout" || maneuver === "rotary") return { type: "roundabout" };
  if (maneuver === "ferry" || maneuver.startsWith("ferry")) return { type: "notification" };
  if (maneuver.startsWith("turn-") || maneuver === "u-turn" || maneuver.startsWith("ramp-")) {
    const modifier = maneuver.replace(/^turn-/, "").replace(/^ramp-/, "").replace(/-/g, " ");
    return { type: "turn", modifier: modifier === "u turn" ? "uturn" : modifier };
  }
  return { type: "continue" };
}

function isFiniteNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

function mapStep(step: unknown): OsrmStep | null {
  if (!step || typeof step !== "object") return null;
  const s = step as Record<string, unknown>;
  const loc = s.start_location as { lat?: unknown; lng?: unknown } | undefined;
  if (!loc || !isFiniteNumber(loc.lat) || !isFiniteNumber(loc.lng)) return null;
  if (!(-90 <= loc.lat && loc.lat <= 90) || !(-180 <= loc.lng && loc.lng <= 180)) return null;
  const { type, modifier } = mapManeuver(typeof s.maneuver === "string" ? s.maneuver : "continue");
  return {
    maneuver: { type, ...(modifier ? { modifier } : {}), location: [loc.lng, loc.lat] },
    name: "",
    distance: isFiniteNumber(s.distance) ? s.distance : 0,
    duration: isFiniteNumber(s.duration) ? s.duration : 0,
    instructions: typeof s.instructions === "string" ? s.instructions : "",
  };
}

/**
 * Map a raw Ola Maps Directions response body onto the OSRM shape.
 * Returns null when the body is not a successful directions response —
 * the route handler turns that into a clean JSON error.
 */
export function mapOlaDirectionsToOsrm(raw: unknown): OsrmShaped | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as { status?: unknown; routes?: unknown };
  if (body.status !== "SUCCESS" || !Array.isArray(body.routes) || body.routes.length === 0) return null;

  const routes = [];
  for (const r of body.routes) {
    if (!r || typeof r !== "object") continue;
    const route = r as Record<string, unknown>;
    const geometry = typeof route.overview_polyline === "string" ? route.overview_polyline : "";
    const rawLegs = Array.isArray(route.legs) ? route.legs : [];
    const legs = [];
    let distance = 0;
    let duration = 0;
    let totalSteps = 0;
    for (const leg of rawLegs) {
      if (!leg || typeof leg !== "object") continue;
      const l = leg as Record<string, unknown>;
      const steps = (Array.isArray(l.steps) ? l.steps : [])
        .map(mapStep)
        .filter((s): s is OsrmStep => s !== null);
      const legDistance = isFiniteNumber(l.distance) ? l.distance : steps.reduce((a, s) => a + s.distance, 0);
      const legDuration = isFiniteNumber(l.duration) ? l.duration : steps.reduce((a, s) => a + s.duration, 0);
      totalSteps += steps.length;
      legs.push({ steps, distance: legDistance, duration: legDuration });
      distance += legDistance;
      duration += legDuration;
    }
    if (!geometry && totalSteps === 0) continue;
    routes.push({ geometry, legs, distance, duration });
  }
  if (routes.length === 0) return null;
  return { code: "Ok", routes };
}

// ── Reverse geocode (SOS patient area) ─────────────────────────────────────
// Turns the patient's trigger coordinates into a short human-readable area
// address so the doctor's offer card + alert screen show WHERE the emergency
// is before accepting. Best-effort: any failure returns null and the callers
// fall back to "patient's location".

export async function reverseGeocodeArea(lat: number, lng: number): Promise<string | null> {
  const token = await getOlaAccessToken();
  if (!token) return null;
  try {
    const res = await fetch(
      `https://api.olamaps.io/places/v1/reverse-geocode?latlng=${lat},${lng}`,
      {
        headers: { Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(OLAMAPS_TIMEOUT_MS),
      },
    );
    if (!res.ok) return null;
    const json = (await res.json()) as {
      status?: unknown;
      results?: Array<{ formatted_address?: unknown }>;
    };
    if (json.status !== "ok" || !Array.isArray(json.results) || json.results.length === 0) {
      return null;
    }
    const addr = String(json.results[0]?.formatted_address ?? "").trim();
    if (!addr) return null;
    // Full Ola formatted addresses run 6-8 segments ("…, Greater Noida, …, Uttar
    // Pradesh, 201009, India") — far too long for the alert title. Keep the
    // first three segments: landmark, road, locality.
    const short = addr.split(",").slice(0, 3).join(",").trim();
    return (short || addr).slice(0, 255);
  } catch {
    return null;
  }
}
