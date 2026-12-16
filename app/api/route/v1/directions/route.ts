import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { requireApiUser } from "@/lib/auth/guard";
import { OLAMAPS_API_KEY, OLAMAPS_ALLOWED_ORIGIN, OLAMAPS_TIMEOUT_MS } from "@/lib/config";
import { getOlaAccessToken, mapOlaDirectionsToOsrm, olaAuthMode } from "@/lib/routing/olamaps";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

/**
 * GET /api/route/v1/directions — routing proxy for the mobile apps.
 *
 * The native clients fetch turn-by-turn routes from HERE, not from the
 * routing provider: this handler forwards origin/destination to the Ola Maps
 * Directions API with the server-side key (OLAMAPS_API_KEY — never shipped
 * in any app bundle) and maps the response onto the OSRM shape the clients
 * already parse (lib/routing/olamaps.ts). A provider swap is backend-only.
 *
 * Origin header: Ola enforces the credential's Allowed Domains against the
 * request Origin, and a server-side call carries none — so every forwarded
 * call sends OLAMAPS_ALLOWED_ORIGIN (the deployment's own origin).
 *
 * Privacy: coordinates are validated and never logged; error responses never
 * echo the API key. Failures return clean JSON ({ message }) with a
 * meaningful status — never an HTML error page, so the mobile fallback path
 * always gets a parseable body.
 */
export async function GET(request: Request) {
  const user = await requireApiUser();
  if (user instanceof Response) {
    // Match the mobile envelope conventions for auth failures.
    const status = user.status;
    return NextResponse.json(
      { message: status === 401 ? "Unauthorized" : "Forbidden" },
      { status },
    );
  }
  const gate = await authorizeFloor(user, "profile", "read");
  if (!gate.ok) return denialResponse(gate);

  if (!OLAMAPS_API_KEY) {
    return NextResponse.json(
      { message: "Routing is not configured on this server." },
      { status: 503 },
    );
  }

  const url = new URL(request.url);
  const origin = url.searchParams.get("origin")?.trim() ?? "";
  const destination = url.searchParams.get("destination")?.trim() ?? "";
  if (!isValidCoordPair(origin) || !isValidCoordPair(destination)) {
    return NextResponse.json({ message: "Invalid coordinates." }, { status: 400 });
  }

  const buildUrl = (withApiKey: boolean) =>
    `https://api.olamaps.io/routing/v1/directions` +
    `?origin=${encodeURIComponent(origin)}` +
    `&destination=${encodeURIComponent(destination)}` +
    (withApiKey ? `&api_key=${encodeURIComponent(OLAMAPS_API_KEY ?? "")}` : "");

  const authMode = olaAuthMode();
  if (authMode === "none") {
    return NextResponse.json(
      { message: "Routing is not configured on this server." },
      { status: 503 },
    );
  }

  const callUpstream = async (): Promise<Response> => {
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      "X-Request-Id": randomUUID(),
      // Ola's Allowed-Domains check reads the Origin header; a server call
      // has none, so the deployment's own origin is sent explicitly.
      Origin: OLAMAPS_ALLOWED_ORIGIN,
    };
    let url = buildUrl(false);
    if (authMode === "oauth") {
      const token = await getOlaAccessToken();
      if (!token) throw new Error("token");
      headers.Authorization = `Bearer ${token}`;
    } else {
      url = buildUrl(true);
    }
    return fetch(url, {
      method: "POST",
      headers,
      signal: AbortSignal.timeout(OLAMAPS_TIMEOUT_MS),
      redirect: "error",
    });
  };

  let raw: unknown;
  try {
    let res = await callUpstream();
    // An expired/invalidated token surfaces as 401 — force-refresh once and retry.
    if (res.status === 401 && authMode === "oauth") {
      await getOlaAccessToken(true);
      res = await callUpstream();
    }
    if (!res.ok) {
      const detail = res.status === 429 ? "Routing provider rate limit reached." : `Routing provider error (${res.status}).`;
      return NextResponse.json({ message: detail }, { status: res.status === 429 ? 429 : 502 });
    }
    raw = await res.json();
  } catch {
    return NextResponse.json({ message: "Routing provider unreachable." }, { status: 504 });
  }

  const mapped = mapOlaDirectionsToOsrm(raw);
  if (!mapped) {
    return NextResponse.json({ message: "No route found." }, { status: 404 });
  }
  // Raw OSRM-shaped body on purpose (no { data } envelope) — the mobile
  // routing client parses this shape directly.
  return NextResponse.json(mapped);
}

/** "lat,lng" with finite, in-range numbers — same bounds the client validates. */
function isValidCoordPair(value: string): boolean {
  const parts = value.split(",");
  if (parts.length !== 2) return false;
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  return (
    Number.isFinite(lat) && Number.isFinite(lng) &&
    lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180
  );
}
