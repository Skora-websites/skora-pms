import "server-only";

import { z } from "zod";

/**
 * Request schemas for the appointments domain (specs/api-platform — one
 * validation seam; specs/domain-services — the appointments domain owns its
 * request shapes).
 *
 * The booking flow hands values to `createPatientAppointment` as FormData,
 * and the ACTION owns every business message ("Please choose a doctor.",
 * duplicate-booking conflicts, …). So the schema declares shape + coercion
 * only: missing fields stay optional and the action's messages are
 * preserved verbatim; structurally-broken bodies (non-string dates, absurd
 * ids) fail here uniformly before the action runs.
 */

/** POST /api/mobile/patient/appointments body — JSON mirror of the form's keys. */
export const patientBookingSchema = z.object({
  doctorId: z.coerce.string().optional(),
  date: z.coerce.string().optional(),
  time: z.coerce.string().optional(),
  caseType: z.coerce.string().optional(),
  forMemberName: z.coerce.string().optional(),
  forMemberRelationship: z.coerce.string().optional(),
  clinicId: z.coerce.number().int().positive().optional(),
});

/** `?page=` query shape shared by paginated lists (clamped by the helper). */
export const pageQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
});
