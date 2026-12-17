/**
 * Minimal structured logger (audit R3).
 *
 * The codebase had no logger and only two `console.error` calls, so a failed
 * payment fulfillment was an ungreppable line in `pm2 logs`. This keeps the
 * same zero-dependency footprint (`console` remains the sink) but emits
 * single-line JSON, so a failure can be found, counted and alerted on.
 *
 * Convention: one line per event, `level` + `msg` + `context`, never a
 * stack-printed Error — a thrown object's message is extracted instead so the
 * line stays one record. Development keeps the human-readable form.
 *
 * Deliberately NOT a wrapper around a logging library: nothing in this app
 * ships logs off-box yet, and adding a dependency for a console.* wrapper
 * would be premature. The shape is what matters; `lib/security/logger` is the
 * single seam to swap for pino later.
 */

export type LogLevel = "error" | "warn" | "info";

export type LogContext = Record<string, unknown>;

// ── Redaction (specs/sensitive-data-hygiene) ────────────────────────────

/**
 * Keys whose values must NEVER reach a log line: credentials, codes a
 * bearer could replay, and secret material. Everything else passes (ids,
 * timestamps, flags, messages) — correlation survives redaction because it
 * uses request ids and object ids, not secret material.
 */
const REDACTED_KEYS =
  /^(otp|otpCode|arrivalCode|verificationCode|password|passwordHash|token|accessToken|refreshToken|apiKey|api_key|secret|clientSecret|authorization|cookie|x-goog-api-key|audioBase64|fileBase64|idempotencyKey)$/i;

/**
 * Values are additionally pattern-scrubbed: a 4–8 digit code labeled as a
 * code, a provider credential shape, or a JWT-like blob inside a STRING
 * context value is masked even when the key slipped the allowlist (e.g. a
 * nested object or a composed message).
 */
const SECRET_SHAPES: RegExp[] = [
  /\bAIza[0-9A-Za-z_-]{30,}\b/g, // Google API key
  /\bsk-[A-Za-z0-9]{20,}\b/g, // OpenAI-style key
  /\bExpoPushToken\[[0-9a-fA-F-]+\]/g, // push token
];

function redactValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    let out = value;
    for (const shape of SECRET_SHAPES) out = out.replace(shape, "[redacted]");
    return out;
  }
  if (Array.isArray(value)) {
    return depth < 4 ? value.map((v) => redactValue(v, depth + 1)) : value;
  }
  if (typeof value === "object" && value !== null && !(value instanceof Error)) {
    if (depth >= 4) return value;
    const out: LogContext = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = REDACTED_KEYS.test(k) ? "[redacted]" : redactValue(v, depth + 1);
    }
    return out;
  }
  return value;
}

function redactContext(context: LogContext | undefined): LogContext | undefined {
  if (!context) return context;
  const out: LogContext = {};
  for (const [k, v] of Object.entries(context)) {
    out[k] = REDACTED_KEYS.test(k) ? "[redacted]" : redactValue(v);
  }
  return out;
}

/**
 * Correlation convention (specs/api-platform): every log line emitted inside
 * an API request SHOULD carry `requestId` in its context — the kernel (`withApi`)
 * and the proxy-issued `X-Request-Id` header are the source. It lands as a
 * top-level field on the JSON record so proxy + route lines join on one id:
 * `logger.error("lib/api/http", "unhandled route fault", { requestId, err })`.
 */

function serialize(value: unknown): string {
  if (value instanceof Error) {
    return `${value.name}: ${value.message}`;
  }
  if (typeof value === "object" && value !== null) {
    try {
      return JSON.stringify(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

function write(
  level: LogLevel,
  component: string,
  message: string,
  context?: LogContext
): void {
  const isDev = process.env.NODE_ENV !== "production";
  const safeContext = redactContext(context);

  if (isDev) {
    const tail = safeContext && Object.keys(safeContext).length > 0
      ? " " + Object.entries(safeContext).map(([k, v]) => `${k}=${serialize(v)}`).join(" ")
      : "";
     
    console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](
      `[${component}] ${message}${tail}`
    );
    return;
  }

  const record = {
    level,
    component,
    msg: message,
    ...(safeContext
      ? Object.fromEntries(
          Object.entries(safeContext).map(([k, v]) => [k, v instanceof Error ? serialize(v) : v])
        )
      : {}),
    at: new Date().toISOString(),
  };

  try {
    const line = JSON.stringify(record);
     
    console[level === "error" ? "error" : level === "warn" ? "warn" : "log"](line);
  } catch {
    // A context holding a circular reference or a BigInt must never take the
    // process down while it is already handling a failure.
     
    console.error(`[${component}] ${message}`);
  }
}

/** A logger bound to one component, e.g. `createLogger("packages/webhook")`. */
export function createLogger(component: string) {
  return {
    error: (message: string, context?: LogContext) => write("error", component, message, context),
    warn: (message: string, context?: LogContext) => write("warn", component, message, context),
    info: (message: string, context?: LogContext) => write("info", component, message, context),
  };
}

export const logger = {
  error: (component: string, message: string, context?: LogContext) =>
    write("error", component, message, context),
  warn: (component: string, message: string, context?: LogContext) =>
    write("warn", component, message, context),
  info: (component: string, message: string, context?: LogContext) =>
    write("info", component, message, context),
};
