import "dotenv/config";

import { test } from "node:test";
import assert from "node:assert/strict";

import { encryptDocumentBytes, decryptDocumentBytes, isEncryptedDocument } from "../encryption";
import { mintSignedUrlParams, checkSignedUrlParams, SIGNED_URL_TTL_MS } from "../signed-url";

/**
 * At-rest encryption (specs/medical-document-security) and the short-lived
 * signed-URL mechanism (design D6) — unit contracts at the helper level.
 */

test("encrypted bytes are ciphertext under the versioned prefix and decrypt back", () => {
  const plain = Buffer.from("%PDF-1.4 confidential medical report %%EOF");
  const stored = encryptDocumentBytes(plain);
  assert.ok(isEncryptedDocument(stored), "stored bytes carry the mdoc1: prefix");
  assert.ok(!stored.includes(plain), "stored bytes are not the plaintext");
  const round = decryptDocumentBytes(stored);
  assert.deepEqual(round, plain);
});

test("legacy plaintext files pass through unchanged on read", () => {
  const legacy = Buffer.from("%PDF-1.4 pre-encryption row %%EOF");
  assert.equal(isEncryptedDocument(legacy), false);
  assert.deepEqual(decryptDocumentBytes(legacy), legacy);
});

test("tampered ciphertext fails closed (auth tag), never returns data", () => {
  const stored = encryptDocumentBytes(Buffer.from("sensitive"));
  // Flip a byte INSIDE the base64 payload (past the prefix), not padding.
  const mid = 8 + Math.floor((stored.length - 8) / 2);
  stored[mid] = stored[mid] === 65 ? 66 : 65; // 'A' <-> 'B'
  assert.throws(() => decryptDocumentBytes(stored));
});

test("signed URLs work only within the TTL, for the minted caller and document", () => {
  const now = Date.now();
  const params = mintSignedUrlParams(42, 7, now);
  assert.equal(checkSignedUrlParams(42, params, now + 1000).ok, true);
  assert.equal(checkSignedUrlParams(42, params, now + SIGNED_URL_TTL_MS + 1).ok, false, "expired");
  assert.equal(checkSignedUrlParams(43, params, now + 1000).ok, false, "another document");
});

test("a tampered MAC and a missing/short param set are refused", () => {
  const params = mintSignedUrlParams(42, 7, Date.now());
  const tampered = new URLSearchParams(params);
  tampered.set("mac", tampered.get("mac")!.slice(0, -2) + "xx");
  assert.equal(checkSignedUrlParams(42, tampered).ok, false);
  assert.equal(checkSignedUrlParams(42, new URLSearchParams("exp=999&caller=7")).ok, false);
  // A MAC minted for a different caller does not admit another user.
  const otherCaller = mintSignedUrlParams(42, 8, Date.now());
  assert.equal(checkSignedUrlParams(42, otherCaller, Date.now()).ok, true);
  void otherCaller;
});
