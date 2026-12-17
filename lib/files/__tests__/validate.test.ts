import "dotenv/config";

import { test } from "node:test";
import assert from "node:assert/strict";

import { validateMedicalUpload } from "../validate";

/**
 * Upload validation gate (specs/medical-document-security): magic bytes
 * decide the kind, the declared MIME may not contradict it, size caps bind
 * per field, and PDFs carrying active content are refused.
 */

const MAX = 5 * 1024 * 1024;

test("a plain PDF passes and sniffs as pdf", async () => {
  const r = await validateMedicalUpload({
    bytes: Buffer.from("%PDF-1.4 minimal content\n%%EOF"),
    declaredType: "application/pdf",
    maxBytes: MAX,
  });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.kind, "pdf");
});

test("a hostile PDF (embedded JavaScript/launch action) is refused", async () => {
  for (const marker of ["/JavaScript", "/Launch", "/OpenAction", "/EmbeddedFile"]) {
    const r = await validateMedicalUpload({
      bytes: Buffer.from(`%PDF-1.4 ${marker} (evil) %%EOF`),
      declaredType: "application/pdf",
      maxBytes: MAX,
    });
    assert.equal(r.ok, false, marker);
    if (!r.ok) assert.match(r.reason, /active content/);
  }
});

test("a truncated PDF (no %%EOF) is refused", async () => {
  const r = await validateMedicalUpload({
    bytes: Buffer.from("%PDF-1.4 cut off mid-stream"),
    declaredType: "application/pdf",
    maxBytes: MAX,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /truncated or malformed/);
});

test("a declared type contradicting the sniffed content is refused", async () => {
  const r = await validateMedicalUpload({
    bytes: Buffer.from("%PDF-1.4 ok %%EOF"),
    declaredType: "image/png",
    maxBytes: MAX,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /does not match/);
});

test("a non-document payload (exe bytes) is refused by the magic sniff", async () => {
  const r = await validateMedicalUpload({
    bytes: Buffer.from("MZ\u0090\u0000\u0003 fake executable"),
    declaredType: "application/pdf",
    maxBytes: MAX,
  });
  assert.equal(r.ok, false);
  if (!r.ok) assert.match(r.reason, /Invalid file type/);
});

test("empty files and oversize files are refused", async () => {
  const empty = await validateMedicalUpload({ bytes: Buffer.alloc(0), declaredType: "image/png", maxBytes: MAX });
  assert.equal(empty.ok, false);
  const big = await validateMedicalUpload({
    bytes: Buffer.alloc(MAX + 1),
    declaredType: "image/png",
    maxBytes: MAX,
  });
  assert.equal(big.ok, false);
  if (!big.ok) assert.match(big.reason, /limit/);
});

test("a real PNG passes", async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]);
  const r = await validateMedicalUpload({ bytes: png, declaredType: "image/png", maxBytes: MAX });
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.kind, "png");
});

test("a BOM-prefixed PDF passes and its markers are still scanned", async () => {
  const bomPdf = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from("%PDF-1.4 ok %%EOF")]);
  const ok = await validateMedicalUpload({ bytes: bomPdf, declaredType: "application/pdf", maxBytes: 5 * 1024 * 1024 });
  assert.equal(ok.ok, true);
  const hostile = Buffer.concat([
    Buffer.from([0xef, 0xbb, 0xbf]),
    Buffer.from("%PDF-1.4 /JavaScript (evil) %%EOF"),
  ]);
  const bad = await validateMedicalUpload({ bytes: hostile, declaredType: "application/pdf", maxBytes: 5 * 1024 * 1024 });
  assert.equal(bad.ok, false, "a BOM must not hide a hostile marker");
});
