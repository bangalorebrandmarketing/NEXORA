import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta signs webhook bodies (Lead Ads and WhatsApp) with HMAC-SHA256 of the
 * raw request body using the app secret, sent as `X-Hub-Signature-256: sha256=<hex>`.
 * Always verify against the raw bytes, never a re-serialised JSON object.
 */
export function signMetaBody(rawBody: string, appSecret: string): string {
  return "sha256=" + createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex");
}

export function verifyMetaSignature(rawBody: string, header: string | null, appSecret: string | undefined): boolean {
  if (!appSecret || !header || !header.startsWith("sha256=")) return false;
  const expected = Buffer.from(signMetaBody(rawBody, appSecret));
  const given = Buffer.from(header);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

/** Meta's GET verification handshake: echo hub.challenge only when the token matches. */
export function metaVerificationResponse(params: URLSearchParams, verifyToken: string | undefined): string | null {
  if (!verifyToken) return null;
  const mode = params.get("hub.mode");
  const token = params.get("hub.verify_token") ?? "";
  const challenge = params.get("hub.challenge");
  if (mode !== "subscribe" || !challenge) return null;
  const a = Buffer.from(token);
  const b = Buffer.from(verifyToken);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  return challenge;
}
