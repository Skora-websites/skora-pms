import "server-only";

import crypto from "node:crypto";
import { hkdfSignedUrlKey } from "@/lib/security/file-key";

/**
 * Short-lived, single-purpose signed document URLs
 * (specs/medical-document-security, design D6).
 *
 * Stateless HMAC over (documentId, expiry, caller): minting requires the
 * MySQL ownership validation to have ALREADY passed; the URL grants nothing
 * beyond that one document and expires within minutes. The serving route
 * re-validates the MAC + window (and re-checks ownership, so a URL leaked
 * by one caller never widens anyone's access).
 */

export const SIGNED_URL_TTL_MS = 5 * 60 * 1000;

type MacMaterial = { documentId: number; exp: number; callerId: number };

function mac(material: MacMaterial): string {
  return crypto
    .createHmac("sha256", hkdfSignedUrlKey())
    .update(`doc:${material.documentId}:exp:${material.exp}:caller:${material.callerId}`)
    .digest("base64url");
}

/** Mint the query-string params for a signed document URL. */
export function mintSignedUrlParams(documentId: number, callerId: number, now = Date.now()): URLSearchParams {
  const exp = now + SIGNED_URL_TTL_MS;
  const params = new URLSearchParams({ exp: String(exp), caller: String(callerId) });
  params.set("mac", mac({ documentId, exp, callerId }));
  return params;
}

export type SignedUrlCheck = { ok: true; callerId: number } | { ok: false; reason: string };

/** Validate presented signature params for a document. */
export function checkSignedUrlParams(
  documentId: number,
  params: URLSearchParams,
  now = Date.now()
): SignedUrlCheck {
  const exp = Number(params.get("exp"));
  const callerId = Number(params.get("caller"));
  const presented = params.get("mac") ?? "";
  if (!Number.isFinite(exp) || !Number.isFinite(callerId) || !presented) {
    return { ok: false, reason: "malformed" };
  }
  if (now > exp) {
    return { ok: false, reason: "expired" };
  }
  const expected = mac({ documentId, exp, callerId });
  const a = Buffer.from(presented);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return { ok: false, reason: "bad-mac" };
  }
  return { ok: true, callerId };
}
