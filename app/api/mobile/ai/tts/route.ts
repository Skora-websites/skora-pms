import { z } from "zod";
import { withApi, ApiError, redirectError, requireMobileUser, csrfGuard } from "@/app/api/mobile/_helpers";
import { parseBody } from "@/lib/api/validate";
import { authorizeFloor, denialResponse } from "@/lib/authz/http";
import { authRateLimit } from "@/lib/security/rate-limit";
import { consumeDailyQuota } from "@/lib/security/quota";
import { synthesizeSpeech } from "@/lib/ai/tts-provider";
import { AI_TTS_ENABLED, AI_TTS_MAX_TEXT_CHARS } from "@/lib/config";

export const runtime = "nodejs";

/**
 * POST /api/mobile/ai/tts — the authenticated synthesis proxy
 * (specs/ai-tts-proxy). The mobile app holds NO provider credential: it
 * sends briefing text, the server synthesizes with ITS OWN key, and the
 * audio comes back to the authorized caller only.
 *
 * Pipeline: CSRF guard (state-changing) → session → matrix floor (schedule
 * area: the briefing content is schedule data, so the matrix — not an
 * ad-hoc role list — decides who may synthesize) → validation seam →
 * sliding-window rate limit → daily quota → bounded provider sweep.
 * Logs carry ids only, never the briefing text (specs/sensitive-data-hygiene).
 */

const bodySchema = z.object({
  text: z.string().min(1).max(AI_TTS_MAX_TEXT_CHARS),
});

export const POST = withApi(async (request: Request) => {
  const csrf = csrfGuard(request);
  if (csrf) return csrf;

  const user = await requireMobileUser();
  if (user instanceof Response) return user;
  const gate = await authorizeFloor(user, "schedule", "read");
  if (!gate.ok) return denialResponse(gate);

  const body = await parseBody(request, bodySchema);

  if (!AI_TTS_ENABLED) {
    throw new ApiError("AI_PROVIDER_UNAVAILABLE", "AI voice synthesis is not enabled on this server", 503);
  }

  // Sliding-window bound (per user): a burst cannot fan out into provider
  // calls; the structured refusal carries the standard RATE_LIMITED code.
  const limited = await authRateLimit.aiTts(user.id);
  if (!limited.allowed) {
    throw new ApiError(
      "RATE_LIMITED",
      `Too many synthesis requests. Try again in ${Math.ceil(limited.retryAfterMs / 1_000)} second(s).`,
      429
    );
  }

  // Daily per-user quota (Redis, remainder-of-day TTL). The refusal names
  // the reset date — the contract type AiQuotaExceededError.
  const quota = await consumeDailyQuota(user.id);
  if (!quota.allowed) {
    // The reset date rides in the message: the kernel carries `details` only
    // for validation-class errors (specs/api-platform).
    throw new ApiError("AI_QUOTA_EXCEEDED", `Daily voice synthesis quota reached — resets on ${quota.resetsOn}`, 429);
  }

  try {
    const result = await synthesizeSpeech({ text: body.text });
    if (!result.ok) {
      // Bounded sweep exhausted (or not configured): honest structured
      // unavailability — never a hang, never an unbounded retry.
      throw new ApiError("AI_PROVIDER_UNAVAILABLE", "Voice synthesis is temporarily unavailable", 503);
    }
    return {
      data: { audioBase64: result.audioBase64, mimeType: result.mimeType, model: result.model },
    };
  } catch (err) {
    const mapped = redirectError(err);
    if (mapped) return mapped;
    if (err instanceof ApiError) throw err;
    throw new ApiError("AI_PROVIDER_UNAVAILABLE", "Voice synthesis is temporarily unavailable", 503);
  }
});
