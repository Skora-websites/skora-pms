import "dotenv/config";

import { test } from "node:test";
import assert from "node:assert/strict";

import { createLogger } from "../logger";

/**
 * Log redaction (specs/sensitive-data-hygiene): credentials, OTPs, arrival
 * codes and secret-shaped values never reach an emitted line; correlation
 * ids survive. The suite swaps console to capture the emitted record.
 */

function capture(fn: (log: ReturnType<typeof createLogger>) => void): string {
  const lines: string[] = [];
  const orig = { error: console.error, warn: console.warn, log: console.log };
  for (const k of ["error", "warn", "log"] as const) {
    console[k] = (...args: unknown[]) => lines.push(args.map(String).join(" "));
  }
  try {
    fn(createLogger("test"));
  } finally {
    console.error = orig.error;
    console.warn = orig.warn;
    console.log = orig.log;
  }
  return lines.join("\n");
}

test("redacted keys never reach the line (dev and prod forms)", () => {
  const line = capture((log) =>
    log.info("auth step", { requestId: "req-1", otp: "123456", arrivalCode: "ABC123", password: "hunter2" })
  );
  assert.ok(line.includes("requestId=req-1"), "correlation survives");
  assert.ok(!line.includes("123456"), "otp value is gone");
  assert.ok(!line.includes("ABC123"), "arrival code is gone");
  assert.ok(!line.includes("hunter2"), "password is gone");
  assert.ok(line.includes("[redacted]"));
});

test("nested objects are redacted recursively", () => {
  const line = capture((log) =>
    log.warn("payload echo", { requestId: "r2", body: { otp: "987654", note: "fine" } })
  );
  assert.ok(!line.includes("987654"));
  assert.ok(line.includes("fine"));
});

test("credential-shaped values inside strings are pattern-scrubbed", () => {
  const fakeKey = "AIza" + "A".repeat(35);
  const line = capture((log) => log.error("provider call failed", { requestId: "r3", detail: `key=${fakeKey}` }));
  assert.ok(!line.includes(fakeKey), "the credential shape is masked");
  assert.ok(line.includes("[redacted]"));
});

test("correlation fields and object ids pass through untouched", () => {
  const line = capture((log) =>
    log.info("document served", { requestId: "r4", documentId: 42, patientId: 7, decision: "allow" })
  );
  assert.ok(line.includes("documentId=42") && line.includes("patientId=7"));
});
