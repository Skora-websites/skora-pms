import { requireApiUser } from "@/lib/auth/guard";
import { withApi, ApiError, csrfGuard } from "@/app/api/mobile/_helpers";
import { registerDevice } from "@/lib/auth/device-trust";
import { z } from "zod";
import { parseBody } from "@/lib/api/validate";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";

export const runtime = "nodejs";

const registerSchema = z.object({
  deviceId: z.string().min(8).max(128),
  platform: z.enum(["ios", "android"]),
  label: z.string().max(255).optional(),
});

/**
 * POST /api/mobile/devices/register — register the device the caller runs
 * on, bound to the authenticated user (specs/device-trust). Idempotent per
 * (user, device): re-registration updates last-seen, never duplicates, and
 * preserves the server-verified attestation state.
 *
 * The device id arrives in the body (the same stable value the client
 * persists in SecureStore); the header form is accepted as a fallback for
 * the header-sending builds via the trust layer's sanitizer — but the body
 * is authoritative here.
 */
export const POST = withApi(async (request: Request) => {
  const forbidden = csrfGuard(request);
  if (forbidden) return forbidden;
  const user = await requireApiUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "profile", "create");
  if (!gate.ok) return denialResponse(gate);

  const body = await parseBody(request, registerSchema);
  const { attestationState } = await registerDevice({
    userId: user.id,
    deviceId: body.deviceId,
    platform: body.platform,
    label: body.label ?? null,
  });

  return { data: { registered: true, deviceId: body.deviceId, attestationState } };
});
