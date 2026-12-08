import "server-only";

/**
 * Minimal SMTP client used for transactional mail. Avoids a heavy dependency
 * by speaking SMTP directly over node:net/node:tls.
 *
 * Settings are read from the `mail_settings` row (password decrypted from
 * our AES-GCM envelope). When SMTP is not configured, sendMail silently
 * no-ops so callers don't need special-casing.
 */

import net from "node:net";
import tls from "node:tls";
import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { mailSettings, companySettings } from "@/lib/db/schema";
import { decryptSecret } from "@/lib/security/crypto";

type SmtpConfig = {
  host: string;
  port: number;
  secure: boolean;
  user: string;
  pass: string;
  from: string;
  fromName: string;
};

async function loadSmtpConfig(): Promise<SmtpConfig | null> {
  const [mail] = await db.select().from(mailSettings).limit(1);
  const [company] = await db.select().from(companySettings).limit(1);
  if (!mail?.host) return null;
  return {
    host: mail.host,
    port: mail.port ?? 587,
    secure: (mail.encryption ?? "").toLowerCase() === "ssl",
    user: mail.username ?? "",
    pass: decryptSecret(mail.password),
    from: mail.fromAddress ?? company?.companyEmail1 ?? process.env.SMTP_FROM_ADDRESS ?? "no-reply@localhost",
    fromName: mail.fromName ?? company?.companyName ?? "SkoraCare",
  };
}

/**
 * Send a single SMTP command and wait for a reply whose code starts with
 * `expected`. The command is skipped when null (used to await the greeting).
 */
/**
 * SMTP header values must never contain CR/LF — a crafted subject or
 * recipient could otherwise inject additional headers or commands
 * (header/SMTP injection).
 */
function assertHeaderSafe(value: string, label: string): string {
  if (/[\r\n]/.test(value)) {
    throw new Error(`[mail] ${label} contains CR/LF — rejected`);
  }
  return value;
}

function smtpCommand(
  socket: net.Socket,
  command: string | null,
  expected: string
): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      if (!buffer.includes("\r\n")) return;
      const lines = buffer.split("\r\n");
      const last = lines[lines.length - 2] ?? "";
      if (last.length < 4 || last[3] !== "-") {
        cleanup();
        if (last.startsWith(expected)) resolve(last);
        else reject(new Error(`SMTP expected ${expected} response, got: ${last.slice(0, 120)}`));
      }
    };
    const onError = (err: Error) => {
      cleanup();
      reject(err);
    };
    const onClose = () => {
      cleanup();
      reject(new Error("SMTP connection closed unexpectedly"));
    };
    const cleanup = () => {
      socket.off("data", onData);
      socket.off("error", onError);
      socket.off("close", onClose);
    };
    socket.on("data", onData);
    socket.on("error", onError);
    socket.on("close", onClose);
    if (command) socket.write(command + "\r\n");
  });
}

export type MailSendResult = {
  ok: boolean;
  /** "not_configured" — no SMTP row; "send_failed" — SMTP error (details logged);
   *  "ok" — accepted by the server. */
  reason: "ok" | "not_configured" | "send_failed";
  error: string | null;
};

/** Persist the send outcome on the mail_settings row so the Email Setup page
 *  can show the admin WHY mail is failing without server-log access. Best-
 *  effort: never throws, never delays or breaks the send itself. */
async function recordSendOutcome(ok: boolean, error: string | null): Promise<void> {
  try {
    const [row] = await db.select({ id: mailSettings.id }).from(mailSettings).limit(1);
    if (!row) return;
    await db
      .update(mailSettings)
      .set({
        lastError: ok ? null : (error ?? "Unknown SMTP error").slice(0, 500),
        lastAttemptAt: new Date(),
        ...(ok ? { lastSuccessAt: new Date() } : {}),
        updatedAt: new Date(),
      })
      .where(eq(mailSettings.id, row.id));
  } catch {
    // Diagnostics must never break the send path.
  }
}

/**
 * Like sendMail, but reports WHY a send failed so critical flows (OTP
 * verification) can show the user a real error instead of a silent
 * fire-and-forget failure (auth audit: OTP emails were silently dropped when
 * SMTP was unconfigured/misconfigured).
 */
export async function sendMailDetailed(opts: {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}): Promise<MailSendResult> {
  const config = await loadSmtpConfig();
  if (!config) {
    console.error(
      "[mail] send skipped — SMTP is not configured. Configure it under Super Admin → Email Setup."
    );
    return { ok: false, reason: "not_configured", error: "Email sending is not configured." };
  }

  const toList = (Array.isArray(opts.to) ? opts.to : [opts.to]).map((to) =>
    assertHeaderSafe(to, "recipient")
  );
  const subject = assertHeaderSafe(opts.subject, "subject");
  const fromName = assertHeaderSafe(config.fromName, "from name");
  const toHeader = toList.join(", ");

  const socket: net.Socket = config.secure
    ? tls.connect({ host: config.host, port: config.port })
    : net.connect({ host: config.host, port: config.port });

  // Fail fast on a hung/unreachable SMTP server instead of stalling the
  // caller (an OTP request must not wait on a dead relay). destroy(err)
  // surfaces as 'error' on every pending promise below.
  socket.setTimeout(20_000);
  socket.once("timeout", () => socket.destroy(new Error("SMTP connection timed out")));

  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });

    await smtpCommand(socket, null, "220");

    let active: net.Socket = socket;
    if (config.secure) {
      // Implicit TLS: the greeting arrived inside the TLS session.
      await smtpCommand(active, `EHLO ${config.host}`, "250");
    } else {
      // STARTTLS: upgrade the cleartext socket before AUTH, otherwise the
      // password crosses the wire in the clear (the "tls" option used to
      // fall straight through to AUTH LOGIN on the plain socket).
      await smtpCommand(active, `EHLO ${config.host}`, "250");
      await smtpCommand(active, "STARTTLS", "220");
      active = await upgradeToTls(active, config.host);
      // Re-negotiate capabilities over the encrypted channel.
      await smtpCommand(active, `EHLO ${config.host}`, "250");
    }

    if (config.user) {
      await smtpCommand(active, "AUTH LOGIN", "334");
      await smtpCommand(active, Buffer.from(config.user, "utf8").toString("base64"), "334");
      await smtpCommand(active, Buffer.from(config.pass, "utf8").toString("base64"), "235");
    }

    await smtpCommand(active, `MAIL FROM:<${config.from}>`, "250");
    for (const to of toList) {
      await smtpCommand(active, `RCPT TO:<${to}>`, "250");
    }

    await smtpCommand(active, "DATA", "354");
    const headers = [
      `From: ${fromName} <${config.from}>`,
      `To: ${toHeader}`,
      `Subject: ${subject}`,
      "MIME-Version: 1.0",
      `Content-Type: ${opts.html ? "text/html" : "text/plain"}; charset=utf-8`,
      "",
      opts.html ?? opts.text,
    ];
    await smtpCommand(active, headers.join("\r\n").replace(/\r?\n/g, "\r\n") + "\r\n.", "250");

    await smtpCommand(active, "QUIT", "221");
    active.end();
    await recordSendOutcome(true, null);
    return { ok: true, reason: "ok", error: null };
  } catch (err) {
    socket.destroy();
    const message = err instanceof Error ? err.message : String(err);
    console.error("[mail] send failed:", message);
    await recordSendOutcome(false, message);
    return { ok: false, reason: "send_failed", error: message };
  }
}

/**
 * Fire-and-forget sender for non-critical mail (notifications, receipts).
 * Failures are logged server-side and reported as `false`; callers that need
 * the REASON (e.g. OTP delivery) use sendMailDetailed instead.
 */
export async function sendMail(opts: {
  to: string | string[];
  subject: string;
  text: string;
  html?: string;
}): Promise<boolean> {
  const result = await sendMailDetailed(opts);
  return result.ok;
}

/**
 * Wrap a established plaintext socket in TLS (STARTTLS). Node's
 * `tls.connect({ socket })` hijacks the existing connection, so the
 * server sees the upgrade without a new TCP handshake.
 */
function upgradeToTls(plain: net.Socket, servername: string): Promise<tls.TLSSocket> {
  // Node rejects an IP literal as the TLS ServerName (SNI) — deployments that
  // point SMTP at a bare address must send no servername at all.
  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(servername) || servername.includes(":");
  const { promise, resolve, reject } = Promise.withResolvers<tls.TLSSocket>();
  const secureSocket = tls.connect({ socket: plain, ...(isIpLiteral ? {} : { servername }) }, () =>
    resolve(secureSocket)
  );
  secureSocket.once("error", reject);
  return promise;
}