import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { ZodError, z } from "zod";

import { ApiError, classifyError, errorBody, requestIdFor, withApi } from "../http";
import { CrudError } from "../../crud/engine";
import { ERROR_CODES, ERROR_STATUS, isErrorCode } from "../error-codes";

/**
 * The HTTP kernel's contract (specs/api-platform — error envelope, codes,
 * correlation): every failure maps to `{ error, code, requestId }`, an
 * unexpected fault is a generic 500 that never leaks a stack, and the
 * correlation id from the proxy's request header is echoed on every response.
 */

const REQ = (headers: Record<string, string> = {}) =>
  new Request("https://skoracare.test/api/mobile/patient/sos/trigger", {
    method: "POST",
    headers,
  });

test("an ApiError becomes the envelope with its code and status", async () => {
  const handler = withApi(async () => {
    throw new ApiError("SOS_ACTIVE_EXISTS", "You already have an active emergency request.");
  });
  const res = await handler(REQ());
  assert.equal(res.status, ERROR_STATUS.SOS_ACTIVE_EXISTS);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.error, "You already have an active emergency request.");
  assert.equal(body.code, "SOS_ACTIVE_EXISTS");
  assert.ok(typeof body.requestId === "string" && body.requestId.length >= 8);
  assert.equal(res.headers.get("X-Request-Id"), body.requestId, "header echoes the body id");
});

test("an unexpected fault is a generic 500 with no stack leak", async () => {
  const handler = withApi(async () => {
    throw new Error("SELECT * FROM users WHERE secret = 'x' — sensitive internals");
  });
  const res = await handler(REQ());
  assert.equal(res.status, 500);
  const text = await res.text();
  const body = JSON.parse(text) as Record<string, unknown>;
  assert.equal(body.code, "INTERNAL");
  assert.ok(!text.includes("secret"), "no internal detail leaks");
  assert.ok(!text.includes("stack"), "no stack leaks");
  assert.match(String(body.error), /something went wrong/i);
});

test("a duplicate-key race surfaces as 409 CONFLICT, never a 500", () => {
  const dup = Object.assign(new Error("Duplicate entry 'a@b' for key 'users_email_unique'"), {
    errno: 1062,
    code: "ER_DUP_ENTRY",
  });
  const { status, code, message } = classifyError(dup);
  assert.equal(status, 409);
  assert.equal(code, "CONFLICT");
  assert.ok(!message.includes("users_email_unique"), "constraint names stay in logs, not responses");
});

test("a CrudError maps to its status class code", () => {
  const { status, code } = classifyError(new CrudError("No such row", 404));
  assert.equal(status, 404);
  assert.equal(code, "NOT_FOUND");
});

test("a zod error maps to VALIDATION_FAILED with field details", () => {
  const result = z.object({ latitude: z.number() }).safeParse({ latitude: "north" });
  assert.ok(!result.success);
  const { status, code, details } = classifyError(result.error as ZodError);
  assert.equal(status, 400);
  assert.equal(code, "VALIDATION_FAILED");
  assert.ok(Array.isArray(details) && details.length > 0);
});

test("validation details ride along; other classes carry none", () => {
  const withDetails = errorBody("Invalid input.", "VALIDATION_FAILED", "req-1", [{ path: "latitude" }]);
  assert.ok("details" in withDetails);
  const without = errorBody("Denied", "FORBIDDEN", "req-1", ["secret"]);
  assert.ok(!("details" in without), "details must not leak on non-validation errors");
});

test("the correlation id prefers the proxy's header and rejects garbage", () => {
  assert.equal(requestIdFor(REQ({ "x-request-id": "abc12345_def-XYZ" })), "abc12345_def-XYZ");
  const generated = requestIdFor(REQ({ "x-request-id": "../etc/passwd" }));
  assert.notEqual(generated, "../etc/passwd", "an invalid incoming id is replaced");
  assert.ok(requestIdFor(REQ()).length >= 8, "absent header → a fresh id");
});

test("a guard Response passes through untouched but gains the echo header", async () => {
  const handler = withApi(async () => new Response("Unauthorized", { status: 401 }));
  const res = await handler(REQ({ "x-request-id": "guardtest01" }));
  assert.equal(res.status, 401);
  assert.equal(await res.text(), "Unauthorized");
  assert.equal(res.headers.get("X-Request-Id"), "guardtest01");
});

test("success wraps plain data in the { data } envelope", async () => {
  const handler = withApi(async () => ({ data: { requestId: 7 } }));
  const res = await handler(REQ());
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.deepEqual(body.data, { requestId: 7 });
  assert.ok(!("error" in body));
});

test("every registry code has a status and the guard agrees", () => {
  for (const code of ERROR_CODES) {
    assert.ok(Number.isInteger(ERROR_STATUS[code]), `${code} must map to a status`);
    assert.ok(isErrorCode(code));
  }
  assert.equal(isErrorCode("NOT_A_CODE"), false);
});
