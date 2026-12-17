import "dotenv/config";

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * Medical document download route (specs/medical-document-security) —
 * source pins (route modules cannot load under the test runner). The
 * composable pieces are unit-tested directly: the validation gate
 * (validate.test), at-rest encryption and signed URLs
 * (encryption-signed-url.test). This suite pins the ROUTE composition:
 * ownership before bytes, audit on every decision, containment, and
 * transparent decryption.
 */

const routeSource = readFileSync(
  join(import.meta.dirname, "..", "..", "..", "app", "api", "mobile", "patient", "documents", "[id]", "file", "route.ts"),
  "utf8"
);

test("ownership is validated in MySQL before any byte is read", () => {
  const ownsPos = routeSource.indexOf("const ownsRow");
  const readPos = routeSource.indexOf("fs.readFile");
  assert.ok(ownsPos !== -1 && readPos !== -1, "both steps exist");
  assert.ok(ownsPos < readPos, "the ownership decision precedes the file read");
  assert.ok(
    routeSource.includes("row.patientId === callerId"),
    "a patient reads strictly their own row"
  );
  assert.ok(
    routeSource.includes('authorizeObject(sessionUser!, "documents", "read", "patient", row.patientId)'),
    "staff callers pass the object layer over the OWNING patient"
  );
});

test("out-of-scope ids answer the not-found-equivalent", () => {
  assert.ok(
    (routeSource.match(/"Document not found\."/g) ?? []).length >= 4,
    "unknown row, refused ownership, escaped path and missing file all answer 404"
  );
});

test("every served or refused read is audited", () => {
  assert.ok(
    routeSource.includes('action: "phi_read"') &&
      routeSource.includes('action: "authz_denied"'),
    "served reads log phi_read; refusals log authz_denied"
  );
});

test("the read path is containment-checked and decrypts transparently", () => {
  assert.ok(routeSource.includes("resolveWithinStorage"), "path traversal containment on the read path");
  assert.ok(
    routeSource.includes("isEncryptedDocument") && routeSource.includes("decryptDocumentBytes"),
    "mdoc1-prefixed files decrypt; legacy plaintext passes through"
  );
});

test("the signed-URL path re-proves the caller and the own-row equality", () => {
  assert.ok(routeSource.includes("checkSignedUrlParams"), "MAC + expiry validated");
  assert.ok(
    routeSource.includes('userRow.status && userRow.status !== "active"'),
    "a deactivated account cannot ride an unexpired URL"
  );
  assert.ok(
    routeSource.includes("row.patientId === callerId"),
    "the signed path admits exactly the minted caller's own row"
  );
});

test("the response is private and uncacheable", () => {
  assert.ok(routeSource.includes('"Cache-Control": "private, no-store"'), "no shared/proxy caching of PHI");
});
