import "server-only";
import { serverEnv, type ServerEnv } from "@/lib/server-env";

/** What a provider said about one send. `accepted` means the API took it, never that it was delivered. */
export type SendOutcome = { accepted: true; providerMessageId: string } | { accepted: false; error: string };
export interface Attachment { filename: string; contentType: string; bytes: Uint8Array }
export interface EmailMessage { from: string; to: string[]; cc: string[]; bcc: string[]; subject: string; body: string; attachments: Attachment[] }

export const GMAIL_REQUIRED = ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN", "GMAIL_SENDER"] as const satisfies readonly (keyof ServerEnv)[];
export const WHATSAPP_SEND_REQUIRED = ["META_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"] as const satisfies readonly (keyof ServerEnv)[];

export function missing(keys: readonly (keyof ServerEnv)[], env: ServerEnv = serverEnv()) {
  return keys.filter((k) => !env[k]);
}

const b64 = (s: string | Uint8Array) => Buffer.from(s).toString("base64");
const wrap76 = (s: string) => s.replace(/.{1,76}/g, "$&\r\n").trimEnd();
const noCrlf = (s: string) => s.replace(/[\r\n]+/g, " ").trim();
/** RFC 2047 encoded-word for non-ASCII header text. */
const encodeHeader = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);

/** RFC 2822 message (multipart/mixed when there are attachments). Header values are stripped of line breaks. */
export function buildMime(m: EmailMessage, boundary = `nexora_${crypto.randomUUID().replace(/-/g, "")}`): string {
  const headers = [
    `From: ${noCrlf(m.from)}`,
    `To: ${m.to.map(noCrlf).join(", ")}`,
    ...(m.cc.length ? [`Cc: ${m.cc.map(noCrlf).join(", ")}`] : []),
    ...(m.bcc.length ? [`Bcc: ${m.bcc.map(noCrlf).join(", ")}`] : []),
    `Subject: ${encodeHeader(noCrlf(m.subject))}`,
    "MIME-Version: 1.0",
  ];
  const textPart = ["Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64", "", wrap76(b64(m.body))].join("\r\n");
  if (!m.attachments.length) return [...headers, textPart].join("\r\n");
  const parts = [
    textPart,
    ...m.attachments.map((a) => [
      `Content-Type: ${a.contentType}; name="${noCrlf(a.filename).replace(/"/g, "")}"`,
      `Content-Disposition: attachment; filename="${noCrlf(a.filename).replace(/"/g, "")}"`,
      "Content-Transfer-Encoding: base64", "", wrap76(b64(a.bytes)),
    ].join("\r\n")),
  ];
  return [...headers, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`, ""].join("\r\n");
}

/** Gmail API users.messages.send with a base64url RFC 2822 message in `raw`. */
export async function sendGmail(m: Omit<EmailMessage, "from">, fetchImpl: typeof fetch = fetch, env: ServerEnv = serverEnv()): Promise<SendOutcome> {
  const tokenRes = await fetchImpl("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, refresh_token: env.GMAIL_REFRESH_TOKEN! }),
  });
  const token = (await tokenRes.json().catch(() => ({}))) as { access_token?: string; error?: string; error_description?: string };
  if (!tokenRes.ok || !token.access_token) return { accepted: false, error: `Google sign-in failed: ${token.error_description ?? token.error ?? tokenRes.status}` };
  const raw = Buffer.from(buildMime({ ...m, from: env.GMAIL_SENDER! })).toString("base64url");
  const res = await fetchImpl("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: { Authorization: `Bearer ${token.access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ raw }),
  });
  const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
  if (!res.ok || !body.id) return { accepted: false, error: `Gmail refused the message: ${body.error?.message ?? res.status}` };
  return { accepted: true, providerMessageId: body.id };
}

/** WhatsApp Cloud API free-form text (only valid inside the 24-hour customer service window; checked before this call). */
export async function sendWhatsAppText(to: { wa_id: string | null; user_id: string }, text: string, fetchImpl: typeof fetch = fetch, env: ServerEnv = serverEnv()): Promise<SendOutcome> {
  const url = `https://graph.facebook.com/${env.META_GRAPH_VERSION}/${encodeURIComponent(env.WHATSAPP_PHONE_NUMBER_ID!)}/messages`;
  const recipient = to.wa_id ? { to: to.wa_id } : { recipient: to.user_id };
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.META_ACCESS_TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...recipient, type: "text", text: { preview_url: false, body: text } }),
  });
  const body = (await res.json().catch(() => ({}))) as { messages?: { id: string }[]; error?: { message?: string } };
  const id = body.messages?.[0]?.id;
  if (!res.ok || !id) return { accepted: false, error: `WhatsApp refused the message: ${body.error?.message ?? res.status}` };
  return { accepted: true, providerMessageId: id };
}
