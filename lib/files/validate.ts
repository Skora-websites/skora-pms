import "server-only";

/**
 * Upload validation gate (specs/medical-document-security). Deterministic
 * signature and structure checks — no AV daemon dependency: the storage root
 * is server-private and delivery is authenticated, which bounds what a
 * hostile file can do. What this gate enforces:
 *
 * 1. Magic bytes decide the true kind (never the client-declared type).
 * 2. The client-declared MIME type must not CONTRADICT the sniffed kind
 *    (an exe renamed .pdf is refused even though the magic sniff would pass).
 * 3. Per-field size caps (caller-supplied, from lib/config).
 * 4. The malicious-structure gate for PDFs: no /JavaScript, /Launch,
 *    /OpenAction, /EmbeddedFile, /SubmitForm in the raw bytes; the document
 *    must carry %%EOF. Container formats (zip/office) are denied outright —
 *    the allowed kinds are flat PDF/images only.
 */

export type UploadKind = "pdf" | "jpg" | "png" | "webp" | "gif";

export type UploadValidation =
  | { ok: true; kind: UploadKind; bytes: Buffer }
  | { ok: false; reason: string };

/** The MIME types each stored kind may be declared as (superset — browsers disagree). */
const DECLARED_OK: Record<UploadKind, readonly string[]> = {
  pdf: ["application/pdf", "application/octet-stream", "binary/octet-stream", ""],
  jpg: ["image/jpeg", "image/jpg", "application/octet-stream", ""],
  png: ["image/png", "application/octet-stream", ""],
  webp: ["image/webp", "application/octet-stream", ""],
  gif: ["image/gif", "application/octet-stream", ""],
};

/** Magic-byte sniff (imports the audited implementation in lib/utils/uploads). */
async function sniffKind(bytes: Buffer): Promise<UploadKind | null> {
  // Dynamic import keeps this module server-only-clean in tests.
  const { sniffDocument } = await import("@/lib/utils/uploads");
  return sniffDocument(bytes) as UploadKind | null;
}

/** PDF hostile-structure scan: launch/embed/JS actions must not appear. */
const PDF_HOSTILE_RE =
  /\/(JavaScript|JS|Launch|OpenAction|EmbeddedFile|SubmitForm|ImportData)\b/;

export async function validateMedicalUpload(opts: {
  /** Raw file bytes. */
  bytes: Buffer;
  /** The client-declared MIME type ("" when absent). */
  declaredType: string;
  /** Per-field size cap in bytes. */
  maxBytes: number;
  /** Label used in the size error message. */
  fieldLabel?: string;
}): Promise<UploadValidation> {
  if (opts.bytes.length === 0) {
    return { ok: false, reason: "File is empty." };
  }
  if (opts.bytes.length > opts.maxBytes) {
    const mb = Math.round(opts.maxBytes / (1024 * 1024));
    return { ok: false, reason: `File exceeds the ${mb}MB limit for ${opts.fieldLabel ?? "this field"}.` };
  }

  const kind = await sniffKind(opts.bytes);
  if (!kind) {
    return { ok: false, reason: "Invalid file type. Only PDF and image formats (JPEG, PNG, WebP, GIF) are allowed." };
  }

  // Declared vs sniffed: a contradiction means the client lied about the
  // content type — refuse even though the magic bytes pass.
  const declared = (opts.declaredType || "").split(";")[0].trim().toLowerCase();
  if (declared && !DECLARED_OK[kind].includes(declared)) {
    return { ok: false, reason: "The file's declared content type does not match its actual content." };
  }

  if (kind === "pdf") {
    // A UTF-8 BOM before the header (sniffDocument accepts it) is skipped so
    // the marker scan cannot be fooled by a prefix.
    const start = opts.bytes[0] === 0xef && opts.bytes[1] === 0xbb && opts.bytes[2] === 0xbf ? 3 : 0;
    const text = opts.bytes.subarray(start).toString("latin1");
    if (!text.includes("%%EOF")) {
      return { ok: false, reason: "The PDF file is truncated or malformed." };
    }
    if (PDF_HOSTILE_RE.test(text)) {
      return { ok: false, reason: "The PDF file contains active content and is not allowed." };
    }
  }

  return { ok: true, kind, bytes: opts.bytes };
}
