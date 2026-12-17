/**
 * Test double for @/lib/redis — a fake ioredis-shaped client that records
 * eval/del calls and replays scripted eval results (tests/helpers pattern;
 * see doctor-session-stub for the specifier-stub approach).
 */
const evalCalls: { args: unknown[] }[] = [];
const delCalls: string[] = [];
/** Scripted [allowed, retryAfterMs] tuples; each eval call pops the next one.
 * An empty script makes eval THROW (outage path). */
let scripted: Array<[number, number]> = [];
// ── incr/pexpire recording (daily-quota suites; lib/security/quota.ts) ──
const incrCalls: { key: string }[] = [];
const pexpireCalls: { key: string; ms: number }[] = [];
/** Scripted incr results; each incr call pops the next one. An empty script
 * makes incr THROW (outage path — the quota must fail OPEN on that). */
let scriptedIncr: number[] = [];
export function scriptIncrResponses(responses: number[]): void {
  scriptedIncr = [...responses];
}
export function recordedIncrCalls(): { key: string }[] {
  return incrCalls;
}
export function recordedPexpireCalls(): { key: string; ms: number }[] {
  return pexpireCalls;
}
export function resetQuotaRecording(): void {
  incrCalls.length = 0;
  pexpireCalls.length = 0;
  scriptedIncr = [];
}

export function scriptEvalResponses(responses: Array<[number, number]>): void {
  scripted = [...responses];
}
export function failEval(): void {
  scripted = [];
}

export function recordedEvalCalls(): { args: unknown[] }[] {
  return evalCalls;
}
export function recordedDelCalls(): string[] {
  return delCalls;
}
export function resetRecording(): void {
  evalCalls.length = 0;
  delCalls.length = 0;
}

const fake = {
  async eval(...args: unknown[]): Promise<[number, number]> {
    evalCalls.push({ args });
    if (scripted.length === 0) throw new Error("redis outage (test)");
    const next = scripted.shift()!;
    return next;
  },
  async del(key: string): Promise<number> {
    delCalls.push(key);
    return 1;
  },
  async incr(key: string): Promise<number> {
    incrCalls.push({ key });
    if (scriptedIncr.length === 0) throw new Error("redis outage (test)");
    return scriptedIncr.shift()!;
  },
  async pexpire(key: string, ms: number): Promise<number> {
    pexpireCalls.push({ key, ms });
    return 1;
  },
};

export function redisClient(): typeof fake {
  return fake;
}
