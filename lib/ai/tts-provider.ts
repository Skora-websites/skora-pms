import {
  AI_TTS_MODELS,
  AI_TTS_PROVIDER_BASE,
  AI_TTS_PROVIDER_KEY,
  AI_TTS_TIMEOUT_MS,
  AI_TTS_VOICE,
} from "@/lib/config";

/**
 * Server-side synthesis provider call (specs/ai-tts-proxy). The provider
 * credential lives HERE — the client never sees or sends it.
 *
 * Fault model (design D3): every attempt carries an explicit AbortController
 * timeout; the sweep walks the configured model list at most once per model
 * (no per-model retries, no exponential amplification); total failure is the
 * structured AI_PROVIDER_UNAVAILABLE refusal, never a hang.
 */

export type SynthesisResult = { ok: true; audioBase64: string; mimeType: string; model: string };
export type SynthesisFailure = { ok: false; reason: string; attempted: string[] };

export type SynthesisRequest = {
  /** The briefing text. The caller validates length BEFORE calling this. */
  text: string;
  /** Test seam: override the global fetch (unit tests inject a stub). */
  fetchImpl?: typeof fetch;
  /** Test seam: override the configured model sweep. */
  models?: readonly string[];
  /** Test seam: override the configured credential. */
  key?: string;
};

type GeminiResponse = {
  candidates?: { content?: { parts?: { inlineData?: { data?: string; mimeType?: string } }[] } }[];
};

export async function synthesizeSpeech(req: SynthesisRequest): Promise<SynthesisResult | SynthesisFailure> {
  const key = req.key ?? AI_TTS_PROVIDER_KEY;
  if (!key) {
    return { ok: false, reason: "not-configured", attempted: [] };
  }
  const models = req.models ?? AI_TTS_MODELS;
  const fetchImpl = req.fetchImpl ?? fetch;
  const attempted: string[] = [];

  for (const model of models) {
    attempted.push(model);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), AI_TTS_TIMEOUT_MS);
    try {
      const res = await fetchImpl(`${AI_TTS_PROVIDER_BASE}/v1beta/models/${model}:generateContent`, {
        method: "POST",
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": key,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                {
                  text: `Read this briefing warmly and clearly, like a medical assistant: ${req.text}`,
                  speech_metadata: { style: "warm, professional medical assistant" },
                },
              ],
            },
          ],
          generationConfig: {
            responseModalities: ["AUDIO"],
            speechConfig: { voiceConfig: { voice: AI_TTS_VOICE } },
          },
        }),
      });
      if (res.ok) {
        const json = (await res.json()) as GeminiResponse;
        const part = json.candidates?.[0]?.content?.parts?.find((p) => p.inlineData?.data);
        if (part?.inlineData?.data) {
          return {
            ok: true,
            audioBase64: part.inlineData.data,
            mimeType: part.inlineData.mimeType ?? "audio/mp3",
            model,
          };
        }
      }
      // Non-OK or audio-less response: sweep to the next model.
    } catch {
      // Timeout (abort) or network error: sweep to the next model.
    } finally {
      clearTimeout(timer);
    }
  }

  return { ok: false, reason: "all-models-failed", attempted };
}
