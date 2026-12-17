import "dotenv/config";

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * TTS proxy pipeline (specs/ai-tts-proxy) — source pins, the sanctioned
 * pattern for route modules under the test runner (server-only + next/server
 * cannot load with --conditions react-server). The composable pieces are
 * unit-tested directly: config validation (config-validate), the provider
 * sweep (tts-provider), the daily quota (quota), the sliding-window limiter
 * (rate-limit-redis). This suite pins the ROUTE composition of those pieces.
 */

const routeSource = readFileSync(
  join(import.meta.dirname, "..", "..", "..", "app", "api", "mobile", "ai", "tts", "route.ts"),
  "utf8"
);

test("the proxy is session-gated through the shared guards", () => {
  assert.ok(routeSource.includes("csrfGuard(request)"), "state-changing route: CSRF guard first");
  assert.ok(routeSource.includes("requireMobileUser()"), "session gate before anything else");
  assert.ok(
    routeSource.includes('authorizeFloor(user, "schedule", "read")'),
    "the matrix decides who may synthesize (briefing content is schedule data)"
  );
  assert.ok(routeSource.includes("denialResponse(gate)"), "denials ride the standard envelope");
});

test("the request is validated at the seam before any provider call", () => {
  assert.ok(routeSource.includes("parseBody(request, bodySchema)"), "validation seam");
  assert.ok(/text:\s*z\.string\(\)\.min\(1\)\.max\(/.test(routeSource), "bounded text length");
});

test("disabled feature answers structured unavailable, never a provider call", () => {
  assert.ok(
    routeSource.includes("AI_PROVIDER_UNAVAILABLE") && routeSource.includes("AI_TTS_ENABLED"),
    "the enable switch gates before the provider"
  );
});

test("burst bound + daily quota wrap the provider call", () => {
  assert.ok(routeSource.includes("authRateLimit.aiTts(user.id)"), "sliding-window burst bound");
  assert.ok(routeSource.includes("consumeDailyQuota(user.id)"), "daily per-user quota");
  assert.ok(routeSource.includes("AI_QUOTA_EXCEEDED"), "quota refusal is structured");
  assert.ok(routeSource.includes("RATE_LIMITED"), "rate-limit refusal is structured");
});

test("the provider sweep stays bounded and fails honestly", () => {
  assert.ok(
    routeSource.includes("synthesizeSpeech({ text: body.text })"),
    "the sweep lives in the provider module (bounded there, unit-tested)"
  );
  assert.ok(
    !routeSource.includes("for (const model"),
    "the route never re-implements an unbounded retry loop"
  );
  assert.ok(
    (routeSource.match(/AI_PROVIDER_UNAVAILABLE/g) ?? []).length >= 3,
    "unavailable is the structured answer for disabled, exhausted sweep, and unexpected errors"
  );
});

test("no briefing text or provider credential reaches the route's log surface", () => {
  assert.ok(
    !/console\.(log|error|warn|info)/.test(routeSource),
    "the route logs nothing itself (ids-only logging policy, specs/sensitive-data-hygiene)"
  );
  assert.ok(
    !routeSource.includes("x-goog-api-key"),
    "the credential never appears in route code — it lives in the provider module only"
  );
});