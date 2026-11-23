import crypto from "node:crypto";

function getSigningKey(): string {
  return process.env.AUTH_SECRET?.trim() || "skoracare-token-signing-secret-default-32chars";
}

/**
 * Generate a time-limited HMAC token for viewing files/prescriptions in external or in-app web views.
 *
 * @param resource e.g. "prescription", "test-report", "document"
 * @param id The resource ID
 * @param expiresInSeconds Lifetime in seconds (default 1 hour / 3600s)
 */
export function generateFileAccessToken(
  resource: string,
  id: number,
  expiresInSeconds = 3600
): string {
  const exp = Math.floor(Date.now() / 1000) + expiresInSeconds;
  const key = getSigningKey();
  const payload = `${resource}:${id}:${exp}`;
  const sig = crypto.createHmac("sha256", key).update(payload).digest("hex");
  return `${exp}.${sig}`;
}

/**
 * Verify a time-limited HMAC token.
 */
export function verifyFileAccessToken(
  resource: string,
  id: number,
  token: string | null | undefined
): boolean {
  if (!token) return false;
  try {
    const parts = token.split(".");
    if (parts.length !== 2) return false;
    const [expStr, sig] = parts;
    const exp = Number(expStr);
    if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
      return false;
    }
    const key = getSigningKey();
    const payload = `${resource}:${id}:${exp}`;
    const expectedSig = crypto.createHmac("sha256", key).update(payload).digest("hex");
    if (sig.length !== expectedSig.length) return false;
    return crypto.timingSafeEqual(Buffer.from(sig, "hex"), Buffer.from(expectedSig, "hex"));
  } catch {
    return false;
  }
}
