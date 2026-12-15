import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";

import { ERROR_CODES as CONTRACT_CODES } from "../index";
import { ERROR_CODES as BACKEND_CODES } from "../../../lib/api/error-codes";

/**
 * The contracts package is the client-facing mirror of the backend error
 * registry (specs/api-platform — stable machine-readable error codes). The
 * two lists MUST stay in lockstep: a code added on one side without the
 * other fails this suite, so clients can never receive a code their typed
 * parser doesn't know.
 */
test("the shared contracts error codes match the backend registry exactly", () => {
  assert.deepEqual([...CONTRACT_CODES], [...BACKEND_CODES]);
});
