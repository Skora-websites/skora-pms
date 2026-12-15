import "server-only";

import { NextResponse } from "next/server";
import { ZodError } from "zod";

import { CrudError } from "@/lib/crud/engine";
import { isDupKey } from "@/lib/db/dup";
import { logger } from "@/lib/security/logger";
import { ERROR_STATUS, codeForStatus, type ErrorCode } from "./error-codes";

/**
 * The one HTTP kernel for every JSON API route (design D2).
 *
 * A route wrapped in `withApi` gets, without writing any of it itself:
 *  - the response envelope (`{ data }` / `{ error, code, requestId }`),
 *  - a stable machine-readable error code on every failure,
 *  - the request correlation id (from the `X-Request-Id` request header the
 *    proxy sets, generated here only if the proxy did not run — e.g. direct
 *    test invocation), echoed on every response,
 *  - one catch-all that maps `ApiError`, `CrudError`, zod errors, duplicate
 *    keys and unknown faults to the envelope — never leaking a stack trace.
 *
 * Auth guards stay with the route (they compose with the kernel): a guard
 * returning a `Response` is passed through untouched so an unauthenticated
 * caller keeps its 401 before any kernel mapping runs.
 *
 * Migration is incremental: unmigrated routes keep their current behavior,
 * and `app/api/mobile/_helpers.ts` delegates its `apiOk`/`apiError` here so
 * the namespace adopts the kernel one import at a time.
 */

/** Correlation header issued by `proxy.ts` and echoed on every response. */
export const REQUEST_ID_HEADER = "X-Request-Id";

const log = createKernelLogger();

/** Local logger bound here so the kernel's failures are greppable by requestId. */
function createKernelLogger() {
  return {
    error: (message: string, context?: Record<string, unknown>) =>
      logger.error("lib/api/http", message, context),
  };
}

/** A domain-meaningful API failure. Routes throw it; the kernel shapes it. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status?: number,
    readonly details?: unknown
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** Shape of every failure body: legacy `error` plus additive `code`/`requestId`. */
export type ApiErrorBody = {
  error: string;
  code: ErrorCode;
  requestId: string;
};

/** Read (or create) the correlation id for a request. */
export function requestIdFor(request: Request): string {
  const incoming = request.headers.get("x-request-id");
  if (incoming && /^[A-Za-z0-9_-]{8,64}$/.test(incoming)) return incoming;
  return crypto.randomUUID();
}

/** Build the failure envelope body for an error class + request id. */
export function errorBody(
  error: string,
  code: ErrorCode,
  requestId: string,
  details?: unknown
): ApiErrorBody & { details?: unknown } {
  // Details ride along only for validation-class errors — the one class where
  // the client can act on specifics. Everything else keeps details in logs.
  if (code === "VALIDATION_FAILED" && details !== undefined) {
    return { error, code, requestId, details };
  }
  return { error, code, requestId };
}

/** `200 { data }` (+ optional pagination meta) with the correlation header echoed. */
export function apiOkResponse(
  data: unknown,
  requestId: string,
  init?: { status?: number; meta?: unknown; headers?: Record<string, string> }
): NextResponse {
  const body = init?.meta !== undefined ? { data, meta: init.meta } : { data };
  return NextResponse.json(body, {
    status: init?.status ?? 200,
    headers: responseHeaders(requestId, init?.headers),
  });
}

function responseHeaders(
  requestId: string,
  extra?: Record<string, string>
): Record<string, string> {
  return { [REQUEST_ID_HEADER]: requestId, ...(extra ?? {}) };
}

/**
 * Map any thrown value to (status, code, message, details).
 *
 * Order matters: ApiError (domain) → CrudError (generic CRUD) → zod →
 * duplicate key → unknown. Duplicate keys (task 6.3's errno 1062 mapping)
 * map to CONFLICT so a race the database catches surfaces as a 409, not a 500.
 */
export function classifyError(err: unknown): {
  status: number;
  code: ErrorCode;
  message: string;
  details?: unknown;
} {
  if (err instanceof ApiError) {
    return {
      status: err.status ?? ERROR_STATUS[err.code],
      code: err.code,
      message: err.message,
      details: err.details,
    };
  }
  if (err instanceof CrudError) {
    return {
      status: err.status,
      code: codeForStatus(err.status),
      message: err.message,
      details: err.details,
    };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      code: "VALIDATION_FAILED",
      message: "Invalid input.",
      details: err.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
    };
  }
  if (isDupKey(err)) {
    return {
      status: 409,
      code: "CONFLICT",
      message: "That value already exists.",
    };
  }
  return {
    status: 500,
    code: "INTERNAL",
    message: "Something went wrong. Please try again.",
  };
}

/**
 * Wrap a route handler in the kernel.
 *
 * The handler returns a `Response` (its own guards may short-circuit with a
 * plain Response — passed through untouched) or plain data for the success
 * envelope. Correlation id resolution happens here so every migrated route
 * behaves identically without repeating it.
 */
export function withApi<Args extends unknown[]>(
  handler: (
    request: Request,
    ...args: Args
  ) => Promise<Response | { data: unknown; status?: number; meta?: unknown }>
) {
  return async (request: Request, ...args: Args): Promise<Response> => {
    const requestId = requestIdFor(request);
    try {
      const result = await handler(request, ...args);
      if (result instanceof Response) return withRequestIdEcho(result, requestId);
      return apiOkResponse(result.data, requestId, { status: result.status, meta: result.meta });
    } catch (err) {
      const { status, code, message, details } = classifyError(err);
      if (status >= 500) {
        log.error("unhandled route fault", {
          requestId,
          err: err instanceof Error ? err : String(err),
        });
      }
      return NextResponse.json(errorBody(message, code, requestId, details), {
        status,
        headers: responseHeaders(requestId),
      });
    }
  };
}

/** Echo the correlation header on a response built outside the kernel (guards, redirects). */
export function withRequestIdEcho(response: Response, requestId: string): Response {
  const existing = response.headers.get(REQUEST_ID_HEADER);
  if (existing) return response;
  response.headers.set(REQUEST_ID_HEADER, requestId);
  return response;
}
