import "dotenv/config";

import test from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";

import { parseBody, parseQuery, validationFailed } from "../validate";
import { ApiError } from "../http";

/**
 * The validation seam's contract (specs/api-platform — one validation seam):
 * valid input comes back typed, invalid input becomes the kernel's uniform
 * VALIDATION_FAILED 400 with per-field details, before any business logic.
 */

const schema = z.object({
  latitude: z.number(),
  complaint: z.string().optional(),
});

const REQ = (body: unknown) =>
  new Request("https://skoracare.test/api/x", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

test("a valid body comes back typed", async () => {
  const parsed = await parseBody(REQ({ latitude: 12.97, complaint: "chest pain" }), schema);
  assert.equal(parsed.latitude, 12.97);
  assert.equal(parsed.complaint, "chest pain");
});

test("an invalid field becomes VALIDATION_FAILED with field details", async () => {
  await assert.rejects(
    () => parseBody(REQ({ latitude: "north" }), schema),
    (err: unknown) => {
      assert.ok(err instanceof ApiError);
      const apiErr = err as ApiError;
      assert.equal(apiErr.code, "VALIDATION_FAILED");
      assert.equal(apiErr.status, 400);
      const details = apiErr.details as { path: string; message: string }[];
      assert.ok(Array.isArray(details) && details[0].path === "latitude");
      return true;
    }
  );
});

test("a missing required field fails with its own path", async () => {
  await assert.rejects(
    () => parseBody(REQ({ complaint: "no coordinates" }), schema),
    (err: unknown) => {
      const details = (err as ApiError).details as { path: string }[];
      assert.ok(details.some((d) => d.path === "latitude"));
      return true;
    }
  );
});

test("a non-JSON body parses as {} so the schema decides requiredness", async () => {
  await assert.rejects(
    () => parseBody(REQ("not json at all"), schema),
    (err: unknown) => (err as ApiError).code === "VALIDATION_FAILED"
  );
});

test("parseQuery coerces the string map through the schema", () => {
  const qSchema = z.object({
    status: z.enum(["all", "open"]).default("all"),
    page: z.coerce.number().int().positive(),
  });
  const parsed = parseQuery(
    new Request("https://skoracare.test/api/x?page=2"),
    qSchema
  );
  assert.deepEqual(parsed, { status: "all", page: 2 });
});

test("parseQuery rejects an out-of-schema value with a path", () => {
  const qSchema = z.object({ page: z.coerce.number().int().positive() });
  assert.throws(
    () => parseQuery(new Request("https://skoracare.test/api/x?page=0"), qSchema),
    (err: unknown) => {
      const details = (err as ApiError).details as { path: string }[];
      return (err as ApiError).code === "VALIDATION_FAILED" && details[0].path === "page";
    }
  );
});

test("validationFailed builds a ready-to-throw kernel error", () => {
  const err = validationFailed([{ path: "date", message: "Invalid date." }]);
  assert.ok(err instanceof ApiError);
  assert.equal(err.code, "VALIDATION_FAILED");
  assert.equal(err.status, 400);
});
