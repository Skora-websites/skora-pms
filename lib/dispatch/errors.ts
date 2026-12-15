/**
 * Internal control-flow signal for the transaction-safe SOS claim
 * (specs/db-integrity): thrown inside the claim transaction when another
 * doctor's conditional UPDATE won the race, so the whole transaction rolls
 * back (zero rows) and the caller answers the friendly already-taken error.
 *
 * Lives in its own module because `lib/dispatch/actions.ts` is a
 * `"use server"` file — every export there must be an async function.
 */
export class SosClaimLostError extends Error {
  constructor() {
    super("claim lost to a concurrent accept");
    this.name = "SosClaimLostError";
  }
}
