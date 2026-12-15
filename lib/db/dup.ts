/** MySQL/MariaDB duplicate-key detection (errno 1062 / ER_DUP_ENTRY). */

/**
 * Drizzle wraps driver errors in a `DrizzleQueryError` (query/params on the
 * wrapper, the real server error in `cause`), so detection must walk the
 * cause chain — a top-level check alone misses every wrapped duplicate.
 */
function* errorChain(err: unknown): Generator<unknown> {
  let cur: unknown = err;
  for (let depth = 0; cur instanceof Error && depth < 5; depth++) {
    yield cur;
    cur = (cur as { cause?: unknown }).cause;
  }
  yield cur;
}

export function isDupKey(err: unknown): boolean {
  for (const e of errorChain(err)) {
    if (typeof e !== "object" || e === null) continue;
    const c = e as { errno?: number; code?: string };
    if (c.errno === 1062 || c.code === "ER_DUP_ENTRY") return true;
  }
  return false;
}

/** Constraint name from a duplicate-key error's `sqlMessage` ("... for key 'users_email_unique'"), or null. */
export function dupKeyConstraint(err: unknown): string | null {
  for (const e of errorChain(err)) {
    if (typeof e !== "object" || e === null) continue;
    const msg = (e as { sqlMessage?: string }).sqlMessage ?? "";
    const m = msg.match(/for key '([^']+)'/);
    if (m) return m[1];
  }
  return null;
}
