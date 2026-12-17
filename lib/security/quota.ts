import { redisClient } from "@/lib/redis";
import { AI_TTS_DAILY_QUOTA } from "@/lib/config";

/**
 * Per-user daily usage quota (specs/ai-tts-proxy) — a SOFT limit counted in
 * Redis with a TTL of the remainder of the UTC day, so quota state survives
 * instance restarts and resets without a cron sweep.
 *
 * Policy (design D2): Redis outage degrades the quota to best-effort
 * counting — the quota fails OPEN. Authentication and the sliding-window
 * rate limiter still bound the endpoint; the daily quota is an anti-abuse
 * budget, not a security control, so a Redis blip must not block a doctor's
 * emergency workflow feature.
 */

export type QuotaDecision = {
  allowed: boolean;
  /** Used units AFTER this request's increment (when allowed). */
  used: number;
  limit: number;
  /** UTC date (YYYY-MM-DD) the counter resets on. */
  resetsOn: string;
};

function utcDateKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** Milliseconds until the current UTC day ends (counter TTL). */
function msUntilUtcMidnight(now: Date): number {
  const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return midnight - now.getTime();
}

/**
 * Consume one unit of the caller's daily quota. Counts BEFORE the provider
 * call — a failed provider attempt costs a unit (the quota bounds provider
 * spend, which the failed attempt still risks), and a re-entrant caller
 * cannot bypass the counter by triggering failures.
 */
export async function consumeDailyQuota(userId: number, now = new Date()): Promise<QuotaDecision> {
  const resetsOn = utcDateKey(now);
  const denied = (): QuotaDecision => ({ allowed: false, used: -1, limit: AI_TTS_DAILY_QUOTA, resetsOn });
  const redis = redisClient();
  if (!redis) {
    // No Redis configured: the quota cannot persist — fail open (documented).
    return { allowed: true, used: -1, limit: AI_TTS_DAILY_QUOTA, resetsOn };
  }
  const key = `ai-tts:daily:${userId}:${resetsOn}`;
  const ttlMs = msUntilUtcMidnight(now);
  try {
    const used = await redis.incr(key);
    if (used === 1) {
      // PEXPIRE in ms — the shared Redis client speaks ms-style TTLs
      // (rateLimit uses the same units).
      await redis.pexpire(key, ttlMs);
    }
    if (used > AI_TTS_DAILY_QUOTA) return denied();
    return { allowed: true, used, limit: AI_TTS_DAILY_QUOTA, resetsOn };
  } catch {
    // Redis unreachable: fail open (documented above).
    return { allowed: true, used: -1, limit: AI_TTS_DAILY_QUOTA, resetsOn };
  }
}
