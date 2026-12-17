import "dotenv/config";

import nodeModule from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Daily synthesis quota (specs/ai-tts-proxy): a per-user counter in Redis
 * with a TTL of the remainder of the UTC day; exceeding it denies; a Redis
 * outage fails OPEN (the quota is an anti-abuse budget, not a security
 * control — auth + the sliding-window limiter still bound the endpoint).
 * The suite redirects "@/lib/redis" to the recording fake (redis-stub).
 */

const SPECIFIER_STUBS: Record<string, string> = {
  "@/lib/redis": "../../../tests/helpers/redis-stub.ts",
};

const STUB_URLS = Object.values(SPECIFIER_STUBS).map(
  (relative) => new URL(relative, import.meta.url).href
);

type ResolveHook = (
  specifier: string,
  context: unknown,
  nextResolve: (specifier: string, context: unknown) => { url: string }
) => { url: string };

type ModuleWithHooks = { registerHooks: (hooks: { resolve: ResolveHook }) => void };
const moduleWithHooks = nodeModule as unknown as ModuleWithHooks;
moduleWithHooks.registerHooks({
  resolve(specifier, context, nextResolve) {
    const stubIndex = Object.keys(SPECIFIER_STUBS).indexOf(specifier);
    if (stubIndex !== -1) return { url: STUB_URLS[stubIndex], shortCircuit: true };
    return { url: nextResolve(specifier, context).url, shortCircuit: true };
  },
});

type Quota = typeof import("../quota");
let cached: Quota | undefined;
async function quota(): Promise<Quota> {
  if (!cached) cached = await import("../quota");
  return cached;
}

type Stub = {
  resetQuotaRecording: () => void;
  scriptIncrResponses: (responses: number[]) => void;
  recordedIncrCalls: () => { key: string }[];
  recordedPexpireCalls: () => { key: string; ms: number }[];
};
async function stub(): Promise<Stub> {
  return (await import("../../../tests/helpers/redis-stub.js")) as unknown as Stub;
}

const NOW = new Date("2026-12-17T10:00:00Z"); // 14h until UTC midnight

test("under the quota: increments, allows, TTLs the counter to UTC midnight", async () => {
  const { resetQuotaRecording, scriptIncrResponses, recordedIncrCalls, recordedPexpireCalls } = await stub();
  resetQuotaRecording();
  scriptIncrResponses([1, 2]);
  const q = await quota();
  const first = await q.consumeDailyQuota(7, NOW);
  assert.equal(first.allowed, true);
  assert.equal(first.used, 1);
  assert.equal(first.resetsOn, "2026-12-17");

  const calls = recordedIncrCalls();
  assert.equal(calls.length, 1);
  assert.match(calls[0].key, /^ai-tts:daily:7:2026-12-17$/);
  // First increment of the day sets the TTL: less than a full day, more than
  // half — i.e. the remainder-of-the-day window, not a fixed 24h.
  const ttl = recordedPexpireCalls();
  assert.equal(ttl.length, 1);
  assert.ok(ttl[0].ms > 12 * 3600_000 && ttl[0].ms <= 14 * 3600_000, `ttl=${ttl[0].ms}`);
});

test("over the quota: denies", async () => {
  const { resetQuotaRecording, scriptIncrResponses } = await stub();
  resetQuotaRecording();
  // AI_TTS_DAILY_QUOTA default is 40: the 41st increment denies.
  scriptIncrResponses(Array.from({ length: 41 }, (_, i) => i + 1));
  const q = await quota();
  let last = await q.consumeDailyQuota(8, NOW);
  for (let i = 0; i < 40; i++) last = await q.consumeDailyQuota(8, NOW);
  assert.equal(last.allowed, false);
  assert.equal(last.resetsOn, "2026-12-17");
});

test("redis outage fails OPEN (best-effort counting)", async () => {
  const { resetQuotaRecording } = await stub();
  resetQuotaRecording();
  // Empty script → incr throws → the quota must still allow.
  const q = await quota();
  const decision = await q.consumeDailyQuota(9, NOW);
  assert.equal(decision.allowed, true);
});
