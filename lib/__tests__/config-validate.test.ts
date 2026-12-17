import test from "node:test";
import assert from "node:assert/strict";

import { validateEnv } from "../config";

/**
 * Boot-time environment validation contract (specs/secrets-management):
 * every ENABLED feature must have its credential present and well-formed
 * BEFORE the server accepts traffic; all problems are reported at once with
 * named errors; explicitly disabled features need nothing.
 */

/** Run validateEnv with a scoped env: saves, applies, restores in finally. */
function withEnv(overrides: Record<string, string | undefined>, fn: () => void): void {
  const saved: Record<string, string | undefined> = {};
  const keys = new Set([
    ...Object.keys(overrides),
    "AUTH_SECRET",
    "NATIVE_PUSH_ENABLED",
    "EXPO_PUSH_ACCESS_TOKEN",
    "AI_TTS_ENABLED",
    "AI_TTS_PROVIDER_KEY",
    "AI_TTS_MODELS",
  ]);
  for (const k of keys) saved[k] = process.env[k];
  try {
    for (const k of keys) {
      if (k in overrides) {
        if (overrides[k] === undefined) delete process.env[k];
        else process.env[k] = overrides[k];
      }
    }
    fn();
  } finally {
    for (const k of Object.keys(saved)) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
  }
}

/** Baseline: everything the validation checks is happy. */
const BASE = {
  AUTH_SECRET: "x".repeat(32),
  NATIVE_PUSH_ENABLED: "1",
  EXPO_PUSH_ACCESS_TOKEN: "ExpoToken-test-value",
};

const GOOD_TTS = {
  AI_TTS_ENABLED: "1",
  AI_TTS_PROVIDER_KEY: "AIza" + "A".repeat(35),
  AI_TTS_MODELS: "gemini-2.5-flash-preview-tts",
};

test("well-formed environment for enabled features passes", () => {
  withEnv({ ...BASE, ...GOOD_TTS }, () => {
    validateEnv(); // must not throw
  });
});

test("AUTH_SECRET is unconditionally required", () => {
  withEnv({ ...BASE, AUTH_SECRET: undefined }, () => {
    assert.throws(() => validateEnv(), /AUTH_SECRET is required/);
  });
});

test("push enabled without token fails with a named error", () => {
  withEnv({ ...BASE, EXPO_PUSH_ACCESS_TOKEN: undefined }, () => {
    assert.throws(() => validateEnv(), /EXPO_PUSH_ACCESS_TOKEN is not set/);
  });
});

test("push explicitly disabled needs no token", () => {
  withEnv({ ...BASE, NATIVE_PUSH_ENABLED: "0", EXPO_PUSH_ACCESS_TOKEN: undefined }, () => {
    validateEnv(); // must not throw
  });
});

test("AI TTS disabled by default needs no credential", () => {
  withEnv({ ...BASE, AI_TTS_ENABLED: undefined, AI_TTS_PROVIDER_KEY: undefined }, () => {
    validateEnv(); // must not throw
  });
});

test("AI TTS enabled without key fails with a named error", () => {
  withEnv({ ...BASE, AI_TTS_ENABLED: "1", AI_TTS_PROVIDER_KEY: undefined }, () => {
    assert.throws(() => validateEnv(), /AI_TTS_PROVIDER_KEY is not set/);
  });
});

test("AI TTS enabled with malformed key fails the shape check", () => {
  withEnv(
    { ...BASE, AI_TTS_ENABLED: "1", AI_TTS_PROVIDER_KEY: "sk-not-google", AI_TTS_MODELS: "m" },
    () => {
      assert.throws(() => validateEnv(), /does not look like a Google AI Studio key/);
    }
  );
});

test("AI TTS enabled without a model list fails", () => {
  withEnv({ ...BASE, AI_TTS_ENABLED: "1", AI_TTS_PROVIDER_KEY: "AIza" + "A".repeat(35) }, () => {
    assert.throws(() => validateEnv(), /AI_TTS_MODELS is empty/);
  });
});

test("ALL problems are reported at once, not one per restart", () => {
  withEnv(
    {
      AUTH_SECRET: undefined,
      EXPO_PUSH_ACCESS_TOKEN: undefined,
      AI_TTS_ENABLED: "1",
      AI_TTS_PROVIDER_KEY: undefined,
      AI_TTS_MODELS: "gemini-2.5-flash-preview-tts",
    },
    () => {
      try {
        validateEnv();
        assert.fail("expected validateEnv to throw");
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        assert.match(msg, /3 problem/);
        assert.match(msg, /AUTH_SECRET is required/);
        assert.match(msg, /EXPO_PUSH_ACCESS_TOKEN is not set/);
        assert.match(msg, /AI_TTS_PROVIDER_KEY is not set/);
      }
    }
  );
});
