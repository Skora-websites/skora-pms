import "server-only";

import { z } from "zod";

/**
 * Request schemas for the SOS domain (specs/api-platform — one validation
 * seam; specs/domain-services — the sos domain owns its request shapes).
 *
 * Deliberate looseness: the SOS server actions (`lib/dispatch/actions`) own
 * the business validation and their user-facing messages (e.g. the
 * single-active-request guard), and the native app sends numeric
 * coordinates while some flows carry them as strings. So these schemas
 * declare SHAPE and coercion only — requiredness that would change an
 * action's own message stays with the action, and the route keeps
 * domain-meaningful checks where a specific message exists (the OTP prompt).
 * A non-numeric or structurally-broken body still fails here, uniformly,
 * as a kernel `VALIDATION_FAILED` 400 before any business logic runs.
 */

/** `{ id }` path parameter shared by every sos sub-route. */
export const sosIdParamSchema = z.object({
  id: z.coerce.number().int().positive(),
});

/** POST /api/mobile/patient/sos/trigger body. */
export const sosTriggerSchema = z.object({
  latitude: z.coerce.number().finite().optional(),
  longitude: z.coerce.number().finite().optional(),
  radius_km: z.coerce.number().positive().optional(),
  complaint: z.coerce.string().optional(),
  notes: z.coerce.string().optional(),
});

/** POST /api/mobile/doctor/sos/location body — the live GPS ping. */
export const sosLocationSchema = z.object({
  requestId: z.coerce.number().int().positive(),
  latitude: z.coerce.number().finite(),
  longitude: z.coerce.number().finite(),
});

/** POST /api/mobile/doctor/sos/{id}/verify-otp body (requiredness checked in
 * the route to keep the action's specific "Enter the 6-digit code." prompt). */
export const sosOtpSchema = z.object({
  otp: z.string().optional(),
});
