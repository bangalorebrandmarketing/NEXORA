import { describe, expect, it } from "vitest";
import { buildMime, sendGmail, sendWhatsAppText } from "@/server/comms/providers";
import { decisionSchema, emailDraftSchema } from "@/server/comms/schemas";
import { issueSchema, paymentSchema } from "@/server/finance/schemas";
import type { ServerEnv } from "@/lib/server-env";

const env = {
  GOOGLE_CLIENT_ID: "cid", GOOGLE_CLIENT_SECRET: "secret", GMAIL_REFRESH_TOKEN: "rt", GMAIL_SENDER: "team@bbm.test",
  META_ACCESS_TOKEN: "tok", WHATSAPP_PHONE_NUMBER_ID: "123", META_GRAPH_VERSION: "v27.0",
} as unknown as ServerEnv;

function fakeFetch(responses: { status: number; body: unknown }[]) {
  const calls: { url: string; init: RequestInit }[] = [];
  const impl = (async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init });
    const r = responses.shift()!;
    return new Response(JSON.stringify(r.body), { status: r.status, headers: { "Content-Type": "application/json" } });
  }) as unknown as typeof fetch;
  return { impl, calls };
}

describe("email MIME", () => {
  it("strips header injection, encodes non-ASCII subjects and adds attachments", () => {
    const raw = buildMime({ from: "team@bbm.test", to: ["a@x.in"], cc: [], bcc: ["b@x.in"], subject: "Hello\r\nBcc: evil@x.in ₹", body: "Namaste", attachments: [
      { filename: "Quote 1.pdf", contentType: "application/pdf", bytes: new Uint8Array([37, 80, 68, 70]) }] }, "B");
    expect(raw).not.toMatch(/\r\nBcc: evil/);
    expect(raw).toMatch(/^Subject: =\?UTF-8\?B\?/m);
    expect(raw).toMatch(/Bcc: b@x\.in/);
    expect(raw).toMatch(/Content-Type: multipart\/mixed; boundary="B"/);
    expect(raw).toMatch(/filename="Quote 1.pdf"/);
    expect(raw).toContain(Buffer.from("Namaste").toString("base64"));
    expect(raw.trimEnd().endsWith("--B--")).toBe(true);
  });
});

describe("providers", () => {
  it("Gmail: refreshes the token, posts base64url raw, returns the provider id", async () => {
    const f = fakeFetch([{ status: 200, body: { access_token: "at" } }, { status: 200, body: { id: "18c0ffee", threadId: "t" } }]);
    const r = await sendGmail({ to: ["a@x.in"], cc: [], bcc: [], subject: "Hi", body: "Body", attachments: [] }, f.impl, env);
    expect(r).toEqual({ accepted: true, providerMessageId: "18c0ffee" });
    expect(f.calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(f.calls[1].url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect((f.calls[1].init.headers as Record<string, string>).Authorization).toBe("Bearer at");
    const raw = JSON.parse(String(f.calls[1].init.body)).raw as string;
    expect(raw).not.toMatch(/[+/=]/);
    expect(Buffer.from(raw, "base64url").toString()).toMatch(/^From: team@bbm\.test/);
  });

  it("Gmail: a refused token or send is a failure, never a send", async () => {
    let r = await sendGmail({ to: ["a@x.in"], cc: [], bcc: [], subject: "Hi", body: "B", attachments: [] }, fakeFetch([{ status: 400, body: { error: "invalid_grant" } }]).impl, env);
    expect(r).toEqual({ accepted: false, error: "Google sign-in failed: invalid_grant" });
    r = await sendGmail({ to: ["a@x.in"], cc: [], bcc: [], subject: "Hi", body: "B", attachments: [] },
      fakeFetch([{ status: 200, body: { access_token: "at" } }, { status: 403, body: { error: { message: "Insufficient Permission" } } }]).impl, env);
    expect(r.accepted).toBe(false);
  });

  it("WhatsApp: text payload to wa_id, or to the business-scoped id when there is no phone", async () => {
    const f = fakeFetch([{ status: 200, body: { messages: [{ id: "wamid.1" }] } }, { status: 200, body: { messages: [{ id: "wamid.2" }] } }]);
    expect(await sendWhatsAppText({ wa_id: "9198", user_id: "IN.1" }, "Hi", f.impl, env)).toEqual({ accepted: true, providerMessageId: "wamid.1" });
    expect(f.calls[0].url).toBe("https://graph.facebook.com/v27.0/123/messages");
    expect(JSON.parse(String(f.calls[0].init.body))).toEqual({ messaging_product: "whatsapp", recipient_type: "individual", to: "9198", type: "text", text: { preview_url: false, body: "Hi" } });
    await sendWhatsAppText({ wa_id: null, user_id: "IN.1" }, "Hi", f.impl, env);
    expect(JSON.parse(String(f.calls[1].init.body)).recipient).toBe("IN.1");
  });
});

describe("finance and comms validation", () => {
  it("rejects bad recipients, missing rejection notes, backwards due dates and evidence-free payments", () => {
    expect(emailDraftSchema.safeParse({ to: "a@x.in; not-an-email", subject: "s", body: "b" }).success).toBe(false);
    expect(emailDraftSchema.parse({ to: "A@x.in, a@x.in b@y.in", subject: "s", body: "b" }).to).toEqual(["a@x.in", "b@y.in"]);
    expect(decisionSchema.safeParse({ id: crypto.randomUUID(), approve: false, seen_hash: "h" }).success).toBe(false);
    expect(issueSchema.safeParse({ id: crypto.randomUUID(), issue_date: "2027-01-10", due_date: "2027-01-01" }).success).toBe(false);
    expect(paymentSchema.safeParse({ client_id: crypto.randomUUID(), received_on: "2026-12-01", amount: 100, method: "upi", reference: "UTR1", evidence: "" }).success).toBe(false);
  });
});
