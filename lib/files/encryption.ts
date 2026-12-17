import "server-only";

import crypto from "node:crypto";
import { hkdfFileKey } from "@/lib/security/file-key";

/**
 * At-rest encryption for medical document categories
 * (specs/medical-document-security, design D5).
 *
 * Format on disk: `mdoc1:` + base64(iv(12) | authTag(16) | ciphertext),
 * AES-256-GCM under a key derived with a DISTINCT HKDF info label
 * ("file-encryption") — key separation from session signing and the
 * `skc1:` settings-encryption purpose (audit V3 discipline).
 *
 * Legacy tolerance: a stored file WITHOUT the prefix is served as-is
 * through the same ownership-validated read path (no retroactive data
 * migration); new writes are always ciphertext.
 */

const ALGO = "aes-256-gcm";
export const FILE_CIPHER_PREFIX = "mdoc1:";
const IV_LENGTH = 12;
const TAG_LENGTH = 16;

function fileKey(): Buffer {
  return hkdfFileKey();
}

/** Encrypt raw document bytes into the prefixed on-disk format. */
export function encryptDocumentBytes(plain: Buffer): Buffer {
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv(ALGO, fileKey(), iv);
  const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([
    Buffer.from(FILE_CIPHER_PREFIX, "utf8"),
    Buffer.from(Buffer.concat([iv, tag, encrypted]).toString("base64"), "utf8"),
  ]);
}

/**
 * Decrypt a stored document. Returns the plaintext bytes, or the input
 * unchanged when it carries no cipher prefix (legacy plaintext file —
 * the read path still enforces ownership + logging, only the at-rest
 * guarantee is absent for pre-encryption rows).
 */
export function decryptDocumentBytes(stored: Buffer): Buffer {
  const prefix = Buffer.from(FILE_CIPHER_PREFIX, "utf8");
  if (stored.length <= prefix.length || !stored.subarray(0, prefix.length).equals(prefix)) {
    return stored;
  }
  const raw = Buffer.from(stored.subarray(prefix.length).toString("utf8"), "base64");
  if (raw.length < IV_LENGTH + TAG_LENGTH + 1) {
    throw new Error("Corrupt encrypted document (too short).");
  }
  const iv = raw.subarray(0, IV_LENGTH);
  const tag = raw.subarray(IV_LENGTH, IV_LENGTH + TAG_LENGTH);
  const data = raw.subarray(IV_LENGTH + TAG_LENGTH);
  const decipher = crypto.createDecipheriv(ALGO, fileKey(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]);
}

/** Does this stored buffer carry the cipher prefix? */
export function isEncryptedDocument(stored: Buffer): boolean {
  const prefix = Buffer.from(FILE_CIPHER_PREFIX, "utf8");
  return stored.length > prefix.length && stored.subarray(0, prefix.length).equals(prefix);
}
