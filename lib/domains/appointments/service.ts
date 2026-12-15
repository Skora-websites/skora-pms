import "server-only";

/**
 * The appointments domain service (specs/domain-services — one owner per
 * invariant).
 *
 * Facade over the canonical implementations: the booking action owns every
 * booking rule (validation, availability, duplicate finder, doctor-row-lock
 * insert — the double-booking race closes there); the query layer owns the
 * reads and their scoping. Routes and future surfaces call THIS module.
 *
 * Request schemas live in ./schemas (the validation seam imports them).
 */

export { createPatientAppointment } from "@/app/patient/appointments/actions";
export { getPatientAppointments, getUpcomingPatientAppointments } from "@/lib/queries/patient";
export {
  getPracticeAppointments,
  getRecentAppointments,
  type AppointmentRow,
} from "@/lib/queries/doctor";
export { getAvailableSlots } from "@/lib/queries/available-slots";
