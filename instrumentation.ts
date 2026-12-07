/**
 * Next.js instrumentation hook — runs ONCE per server process at boot.
 *
 * Single-instance assertion (reevaluation Phase 1, A4): the rate limiter
 * (`lib/security/rate-limit.ts`) and the SOS dispatch event hub
 * (`lib/dispatch/hub.ts`) are in-memory per process unless REDIS_URL is set.
 * A second Node process silently halves every rate limit and splits the SOS
 * broadcast audience — a CORRECTNESS failure for emergency dispatch, not a
 * performance one (see README "Single instance is a hard constraint" and
 * doc/reevaluation/architecture.md §5).
 *
 * PM2 exposes cluster width as `pm2_cluster_size` (cluster mode) — fork mode
 * cannot multi-bind one port, so it cannot multiply the process silently.
 * When a multi-process layout IS detected without REDIS_URL, the process
 * refuses to serve. Set REDIS_URL (the code path already exists) to lift the
 * restriction deliberately.
 */
export async function register(): Promise<void> {
  // Only the Node.js runtime hosts the limiter/hub; skip the check under Edge
  // (which also lacks process.exit — silences the build warning).
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const clusterSize = Number(process.env.pm2_cluster_size ?? 1);
  const multiInstanceReady = Boolean(process.env.REDIS_URL?.trim());

  if (clusterSize > 1 && !multiInstanceReady) {
    // Thrown (not process.exit) so the check is runtime-portable — a throw in
    // register() fails the server startup, which is exactly the failsafe we
    // want, and keeps Turbopack's Edge-bundle scanner quiet.
    throw new Error(
      `[boot] ${clusterSize} PM2 cluster instances detected but REDIS_URL is not set.\n` +
        `[boot] The rate limiter and SOS dispatch hub are per-process; multiple\n` +
        `[boot] instances would silently break rate limits and emergency broadcasts.\n` +
        `[boot] Run ONE process (pm2 start npm --name skoracare -- start without -i),\n` +
        `[boot] or configure REDIS_URL to enable the shared backends.`
    );
  }

  if (clusterSize > 1 && multiInstanceReady) {
    console.log("[boot] multi-instance detected; Redis-backed limiter + hub active.");
  }
}
