import "server-only";

import type { ZodType } from "zod";

import { ApiError } from "./http";

/**
 * The one request-validation seam (design D4, specs/api-platform).
 *
 * Every route that accepts a body or query validates it here: the schema is
 * declared, the result is typed, and an invalid input becomes the kernel's
 * uniform `VALIDATION_FAILED` 400 — with per-field details — before any
 * business logic runs. No route hand-rolls its own try/parse/react dance.
 *
 * Domain schemas live beside their service (`lib/domains/<d>/schemas.ts`);
 * shapes shared verbatim with the mobile client are mirrored in
 * `packages/api-contracts` as types (the zod schema stays server-side).
 */

/** A `parseBody`/`parseQuery` failure, ready to throw into `withApi`. */
export function validationFailed(issues: { path: string; message: string }[]): ApiError {
  return new ApiError("VALIDATION_FAILED", "Invalid input.", 400, issues);
}

/**
 * Parse a JSON body against `schema`.
 *
 * A structurally-broken body (not JSON at all) and a schema-invalid body are
 * the same failure class here — one uniform 400 either way. An absent body
 * parses as `{}` so schemas decide which fields are required.
 */
export async function parseBody<T>(request: Request, schema: ZodType<T>): Promise<T> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    raw = {};
  }
  const result = schema.safeParse(raw ?? {});
  if (!result.success) {
    throw validationFailed(
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
    );
  }
  return result.data;
}

/** Parse a request's query string against `schema` (values are strings). */
export function parseQuery<T>(request: Request, schema: ZodType<T>): T {
  const params = Object.fromEntries(new URL(request.url).searchParams.entries());
  const result = schema.safeParse(params);
  if (!result.success) {
    throw validationFailed(
      result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }))
    );
  }
  return result.data;
}
