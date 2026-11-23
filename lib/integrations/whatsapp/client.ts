import "server-only";

/**
 * WhatsApp Business Cloud API Integration (Meta Graph API).
 *
 * Provides automated prescription document delivery, appointment reminders,
 * and token queue updates directly to patient WhatsApp numbers.
 *
 * Required environment variables (optional until WhatsApp delivery is active):
 * - WHATSAPP_ACCESS_TOKEN: Meta Graph API User/System Token
 * - WHATSAPP_PHONE_NUMBER_ID: Business WhatsApp Phone Number ID
 * - WHATSAPP_API_VERSION: defaults to "v21.0"
 */

const WHATSAPP_ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
const WHATSAPP_API_VERSION = process.env.WHATSAPP_API_VERSION?.trim() || "v21.0";

export function isWhatsAppConfigured(): boolean {
  return Boolean(WHATSAPP_ACCESS_TOKEN && WHATSAPP_PHONE_NUMBER_ID);
}

/**
 * Normalizes phone numbers to E.164 without '+' or leading zeros.
 * Defaults to India (+91) if 10 digits are passed.
 */
export function normalizeWhatsAppNumber(rawPhone: string): string {
  const digits = rawPhone.replace(/\D/g, "");
  if (digits.length === 10) {
    return `91${digits}`;
  }
  return digits;
}

export type WhatsAppSendResult =
  | { ok: true; messageId: string }
  | { ok: false; error: string };

/**
 * Send a freeform text message via WhatsApp Cloud API.
 * Note: Freeform messages require an active 24-hour service conversation window.
 */
export async function sendWhatsAppMessage(args: {
  to: string;
  text: string;
}): Promise<WhatsAppSendResult> {
  if (!isWhatsAppConfigured()) {
    console.warn("[whatsapp] WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID not set; skipping send.");
    return { ok: false, error: "WhatsApp not configured" };
  }

  const recipient = normalizeWhatsAppNumber(args.to);
  const url = `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "text",
        text: { preview_url: true, body: args.text },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      const errMsg = data?.error?.message || `HTTP ${res.status}`;
      console.error("[whatsapp] Send failed:", errMsg);
      return { ok: false, error: errMsg };
    }

    const messageId = data?.messages?.[0]?.id || "unknown";
    return { ok: true, messageId };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Network error";
    console.error("[whatsapp] Error sending message:", errMsg);
    return { ok: false, error: errMsg };
  }
}

/**
 * Send a PDF Document (e.g. digital prescription) via WhatsApp.
 */
export async function sendWhatsAppDocument(args: {
  to: string;
  documentUrl: string;
  filename: string;
  caption?: string;
}): Promise<WhatsAppSendResult> {
  if (!isWhatsAppConfigured()) {
    console.warn("[whatsapp] WhatsApp not configured; skipping document dispatch.");
    return { ok: false, error: "WhatsApp not configured" };
  }

  const recipient = normalizeWhatsAppNumber(args.to);
  const url = `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;

  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        recipient_type: "individual",
        to: recipient,
        type: "document",
        document: {
          link: args.documentUrl,
          filename: args.filename,
          caption: args.caption,
        },
      }),
    });

    const data = await res.json();
    if (!res.ok) {
      const errMsg = data?.error?.message || `HTTP ${res.status}`;
      console.error("[whatsapp] Document send failed:", errMsg);
      return { ok: false, error: errMsg };
    }

    return { ok: true, messageId: data?.messages?.[0]?.id || "unknown" };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : "Network error";
    console.error("[whatsapp] Error sending document:", errMsg);
    return { ok: false, error: errMsg };
  }
}

/**
 * Specialized helper: Send digital prescription PDF to patient on WhatsApp.
 */
export async function sendPrescriptionOnWhatsApp(args: {
  patientPhone: string;
  patientName: string;
  pdfUrl: string;
  doctorName: string;
  clinicName?: string;
}): Promise<WhatsAppSendResult> {
  const clinic = args.clinicName ? ` at ${args.clinicName}` : "";
  const textMessage =
    `Hello ${args.patientName},\n\n` +
    `Your digital prescription from Dr. ${args.doctorName}${clinic} is ready.\n\n` +
    `You can download and review your prescription here:\n${args.pdfUrl}\n\n` +
    `Please follow your medication schedule as advised. Wishing you good health!\n— SkoraCare`;

  // First try sending document attachment if accessible
  const docResult = await sendWhatsAppDocument({
    to: args.patientPhone,
    documentUrl: args.pdfUrl,
    filename: `Prescription-${args.patientName.replace(/\s+/g, "_")}.pdf`,
    caption: `Prescription from Dr. ${args.doctorName}${clinic}`,
  });

  if (docResult.ok) {
    return docResult;
  }

  // Fallback to text link message
  return sendWhatsAppMessage({
    to: args.patientPhone,
    text: textMessage,
  });
}

/**
 * Specialized helper: Send appointment reminder on WhatsApp.
 */
export async function sendAppointmentReminderOnWhatsApp(args: {
  patientPhone: string;
  patientName: string;
  dateStr: string;
  timeStr: string;
  doctorName: string;
  clinicName?: string;
  tokenNumber?: number | string;
}): Promise<WhatsAppSendResult> {
  const clinic = args.clinicName ? `\nClinic: ${args.clinicName}` : "";
  const token = args.tokenNumber ? `\nToken No: #${args.tokenNumber}` : "";

  const text =
    `Hello ${args.patientName},\n\n` +
    `Reminder: Your appointment with Dr. ${args.doctorName} is scheduled for:\n` +
    `Date: ${args.dateStr}\n` +
    `Time: ${args.timeStr}` +
    token +
    clinic +
    `\n\nPlease arrive 10 minutes prior to your slot. Contact us if you need to reschedule.\n— SkoraCare`;

  return sendWhatsAppMessage({
    to: args.patientPhone,
    text,
  });
}
