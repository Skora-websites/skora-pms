import "server-only";

import net from "node:net";
import tls from "node:tls";
import { db } from "@/lib/db";
import { mailSettings } from "@/lib/db/schema";
import { decryptSecret } from "@/lib/security/crypto";

export type SmtpStage = {
  stage: string;
  ok: boolean;
  detail: string;
};

export type SmtpDiagnosis = {
  configured: boolean;
  /** Failed stage name, or null when every stage passed. */
  failedAt: string | null;
  stages: SmtpStage[];
};

/**
 * Walk the SMTP handshake one stage at a time and report exactly where it
 * breaks — TCP connect, server greeting, EHLO, STARTTLS upgrade, AUTH,
 * MAIL FROM acceptance. sendMailDetailed reports a single error line; this
 * turns "SMTP not working" into the specific misconfiguration.
 *
 * Never sends mail: it stops after the envelope sender (MAIL FROM) is
 * accepted and closes with QUIT.
 */
export async function diagnoseSmtp(): Promise<SmtpDiagnosis> {
  const stages: SmtpStage[] = [];
  const push = (stage: string, ok: boolean, detail: string) => {
    stages.push({ stage, ok, detail });
    return ok;
  };

  const [mail] = await db.select().from(mailSettings).limit(1);
  if (!mail?.host) {
    push("config", false, "No SMTP host saved — fill in the settings above and save first.");
    return { configured: false, failedAt: "config", stages };
  }

  const port = mail.port ?? 587;
  const secure = (mail.encryption ?? "").toLowerCase() === "ssl";
  const host = mail.host;
  const from = mail.fromAddress ?? "no-reply@localhost";
  const user = mail.username ?? "";
  const pass = mail.password ? decryptSecret(mail.password) : "";

  push(
    "config",
    true,
    `host=${host} port=${port} encryption=${mail.encryption || "none"}${secure ? " (implicit SSL)" : " (STARTTLS/plain)"} from=${from}${user ? ` user=${user}` : " (no auth configured)"}`
  );

  const socket: net.Socket = secure
    ? tls.connect({ host, port })
    : net.connect({ host, port });
  socket.setTimeout(15_000);
  socket.once("timeout", () => socket.destroy(new Error("connection timed out after 15s")));

  let active: net.Socket = socket;
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("error", reject);
    });
    if (!push("connect", true, `TCP connected to ${host}:${port}`)) {
      return finish();
    }

    const greeting = await reply(socket, null, "220");
    if (!push("greeting", true, greeting)) return finish();

    if (secure) {
      // Implicit TLS: the greeting already arrived inside the TLS session.
      const ehlo = await reply(active, `EHLO ${host}`, "250");
      if (!push("ehlo", true, ehlo)) return finish();
    } else {
      // One reply covers the whole multiline EHLO response (250-A … 250 B);
      // a second read would hang waiting for bytes that never come.
      const ehlo = await reply(active, `EHLO ${host}`, "250");
      if (!push("ehlo", true, ehlo)) return finish();

      const starttls = await reply(active, "STARTTLS", "220");
      if (!push("starttls", true, "STARTTLS accepted — upgrading to TLS")) return finish();
      active = await upgrade(active, host);
      push("starttls", true, "TLS session established");
      const ehlo2 = await reply(active, `EHLO ${host}`, "250");
      if (!push("ehlo", true, `post-TLS EHLO: ${ehlo2}`)) return finish();
    }

    if (user) {
      const r1 = await reply(active, "AUTH LOGIN", "334");
      if (!push("auth", true, "server accepted AUTH LOGIN prompt")) return finish();
      await reply(active, Buffer.from(user, "utf8").toString("base64"), "334");
      if (!push("auth", true, "username accepted")) return finish();
      const r3 = await reply(active, Buffer.from(pass, "utf8").toString("base64"), "235");
      if (!push("auth", true, "password accepted — authentication OK")) return finish();
    } else {
      push("auth", true, "skipped (no username configured)");
    }

    const mailFrom = await reply(active, `MAIL FROM:<${from}>`, "250");
    if (!push("sender", true, `MAIL FROM accepted (${from})`)) return finish();
    push("done", true, "Handshake OK — the SMTP server accepts this config. If real sends still fail, the issue is the recipient or content filtering.");
    return finish();
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    push(stages[0]?.stage === "config" && stages.length === 1 ? "connect" : currentStage(stages), false, message);
    return finish();
  }

  function currentStage(list: SmtpStage[]): string {
    const last = list[list.length - 1];
    if (!last) return "connect";
    // The stage after the last OK one is where we are.
    const order = ["connect", "greeting", "ehlo", "starttls", "auth", "sender", "done"];
    const i = order.indexOf(last.stage);
    return order[Math.min(i + 1, order.length - 2)] ?? "connect";
  }

  function finish(): SmtpDiagnosis {
    try {
      active.end();
    } catch {
      /* already closed */
    }
    socket.destroy();
    const failed = stages.find((s) => !s.ok);
    return { configured: true, failedAt: failed?.stage ?? null, stages };
  }
}

/** SMTP reply lines can span multiple lines (250-A … 250 OK); read until the
 *  terminating line whose 4th char is a space. */
function reply(socket: net.Socket, command: string | null, expected: string): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    let buffer = "";
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      const lines = buffer.split("\r\n");
      const last = lines[lines.length - 2] ?? "";
      if (last.length < 4 || last[3] === "-") return; // multi-line reply continues
      cleanup();
      if (last.startsWith(expected)) resolve(buffer.trim().slice(0, 200));
      else reject(new Error(`server said: ${buffer.trim().slice(0, 200)} (expected ${expected})`));
    };
    const onError = (err: Error) => { cleanup(); reject(err); };
    const onClose = () => { cleanup(); reject(new Error("connection closed by server")); };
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

function upgrade(plain: net.Socket, servername: string): Promise<tls.TLSSocket> {
  const isIpLiteral = /^\d{1,3}(\.\d{1,3}){3}$/.test(servername) || servername.includes(":");
  const { promise, resolve, reject } = Promise.withResolvers<tls.TLSSocket>();
  const secureSocket = tls.connect({ socket: plain, ...(isIpLiteral ? {} : { servername }) }, () =>
    resolve(secureSocket)
  );
  secureSocket.once("error", reject);
  return promise;
}
