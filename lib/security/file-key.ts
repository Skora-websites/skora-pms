import "server-only";

import crypto from "node:crypto";
import { SECRETS_ENCRYPTION_KEY } from "@/lib/config";

/**
 * Key derivation for at-rest MEDICAL DOCUMENT encryption — a third, distinct
 * HKDF purpose label ("file-encryption"), separate from session signing and
 * from `skc1:` settings encryption (audit V3 key-separation discipline):
 * rotating AUTH_SECRET to kill sessions orphans neither settings values nor
 * document ciphertext.
 */

const SALT = Buffer.from("skoracare-secret-encryption-v1", "utf8");

function hkdf(secret: string, info: string): Buffer {
  return Buffer.from(
    crypto.hkdfSync("sha256", Buffer.from(secret, "utf8"), SALT, Buffer.from(info, "utf8"), 32)
  );
}

export function hkdfFileKey(): Buffer {
  if (SECRETS_ENCRYPTION_KEY) {
    return hkdf(SECRETS_ENCRYPTION_KEY, "file-encryption");
  }
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET env var is not set — cannot derive the document encryption key.");
    }
    return crypto.createHash("sha256").update("skoracare-local-dev").digest();
  }
  return hkdf(secret, "file-encryption");
}

/** Distinct purpose label for the short-lived signed-URL MAC (design D6). */
export function hkdfSignedUrlKey(): Buffer {
  const secret = process.env.AUTH_SECRET;
  if (!secret) {
    if (process.env.NODE_ENV === "production") {
      throw new Error("AUTH_SECRET env var is not set — cannot derive the signed-URL key.");
    }
    return crypto.createHash("sha256").update("skoracare-local-dev").digest();
  }
  return hkdf(secret, "signed-url-mac");
}
