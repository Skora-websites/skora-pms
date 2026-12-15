import "server-only";

/**
 * The SOS domain service (specs/domain-services).
 *
 * Facade over `lib/dispatch` — per design D5, no logic moves: the dispatch
 * module IS the sos domain's engine (discovery, offers, claim, expiry,
 * escalation, ledger all live there with their own tests). This module is
 * the domain's single import surface: routes and server actions call the
 * service, never the dispatch internals directly, so the boundary is
 * greppable and the engine can be reorganized without touching callers.
 *
 * Request schemas live in ./schemas (the validation seam imports them).
 */

export {
  triggerSos,
  acceptSos,
  declineSos,
  cancelSos,
  completeSos,
  markSosArrived,
  verifySosOtp,
  updateDoctorLocation,
  rateSosCase,
  setDoctorOnDuty,
  getMySosHistoryPage,
  getMySosHistory,
  getMySosCaseHistoryPage,
  getMySosCaseHistory,
} from "@/lib/dispatch/actions";

export { expireStalePendingRequest } from "@/lib/dispatch/expiry";
export { sweepPendingRequest } from "@/lib/dispatch/discovery";
export { escalateStaleRequest } from "@/lib/dispatch/escalation";
export { releaseUnresponsiveClaim } from "@/lib/dispatch/release";
