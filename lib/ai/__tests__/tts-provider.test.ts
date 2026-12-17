import "dotenv/config";

import { test } from "node:test";
import assert from "node:assert/strict";

import { synthesizeSpeech } from "../tts-provider";

/**
 * Provider-call contract (specs/ai-tts-proxy, design D3): the credential is
 * injected per request (the server's own key); the sweep walks the model
 * list at most once per model; the first audio-bearing response wins; total
 * failure is the structured unavailability result — never a hang.
 */

const AUDIO_JSON = (data: string) => ({
  ok: true,
  json: async () => ({ candidates: [{ content: { parts: [{ inlineData: { data, mimeType: "audio/mp3" } }] } }] }),
});

const KEY = "test-key";

test("first model success returns base64 audio with mime and model", async () => {
  const seen: string[] = [];
  const result = await synthesizeSpeech({
    text: "Good morning doctor",
    key: KEY,
    models: ["m-one", "m-two"],
    fetchImpl: (async (url: RequestInfo | URL) => {
      seen.push(String(url));
      return AUDIO_JSON("QUUDTA==") as unknown as Response;
    }) as typeof fetch,
  });
  assert.equal(result.ok, true);
  if (result.ok) {
    assert.equal(result.audioBase64, "QUUDTA==");
    assert.equal(result.mimeType, "audio/mp3");
    assert.equal(result.model, "m-one");
  }
  assert.equal(seen.length, 1);
  assert.ok(seen[0].includes("/v1beta/models/m-one:generateContent"));
});

test("first model failure sweeps to the next model (once per model)", async () => {
  const seen: string[] = [];
  const result = await synthesizeSpeech({
    text: "briefing",
    key: KEY,
    models: ["m-one", "m-two"],
    fetchImpl: (async (url: RequestInfo | URL) => {
      seen.push(String(url));
      if (seen.length === 1) return { ok: false, status: 500 } as unknown as Response;
      return AUDIO_JSON("QUUDTA==") as unknown as Response;
    }) as typeof fetch,
  });
  assert.equal(result.ok, true);
  if (result.ok) assert.equal(result.model, "m-two");
  assert.equal(seen.length, 2);
});

test("a response without audio sweeps on; total failure is structured", async () => {
  let calls = 0;
  const result = await synthesizeSpeech({
    text: "briefing",
    key: KEY,
    models: ["m-one", "m-two"],
    fetchImpl: (async () => {
      calls++;
      if (calls === 1)
        return {
          ok: true,
          json: async () => ({ candidates: [{ content: { parts: [{ text: "no audio" }] } }] }),
        } as unknown as Response;
      throw new Error("network down");
    }) as typeof fetch,
  });
  assert.equal(result.ok, false);
  if (!result.ok) {
    assert.equal(result.reason, "all-models-failed");
    assert.deepEqual(result.attempted, ["m-one", "m-two"]);
  }
});

test("no credential configured is a structured not-configured refusal", async () => {
  const result = await synthesizeSpeech({ text: "x", key: "", models: ["m-one"], fetchImpl: undefined as never });
  assert.equal(result.ok, false);
  if (!result.ok) assert.equal(result.reason, "not-configured");
});

test("the provider request carries the credential header and TTS shaping", async () => {
  let captured: RequestInit | undefined;
  await synthesizeSpeech({
    text: "briefing",
    key: KEY,
    models: ["m-one"],
    fetchImpl: (async (_url: RequestInfo | URL, init?: RequestInit) => {
      captured = init;
      return AUDIO_JSON("QUUDTA==") as unknown as Response;
    }) as typeof fetch,
  });
  const headers = captured?.headers as Record<string, string>;
  assert.equal(headers["x-goog-api-key"], KEY);
  const body = JSON.parse(String(captured?.body));
  assert.equal(body.generationConfig.responseModalities[0], "AUDIO");
  assert.ok(String(body.contents[0].parts[0].text).includes("briefing"));
});
