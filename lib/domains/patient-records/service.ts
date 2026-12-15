import "server-only";

/**
 * The patient-records domain service (specs/domain-services).
 *
 * Facade over the canonical implementations of the patient's own clinical
 * record surfaces — family dependents, vitals, patient messages, documents.
 * Sensitive writes on these tables never go through generic CRUD; this
 * module is the sanctioned surface.
 */

export { getDoctorPatients } from "@/lib/queries/doctor";
