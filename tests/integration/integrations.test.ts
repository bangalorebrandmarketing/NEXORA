import { afterAll, describe, expect, it } from "vitest";
import { randomUUID } from "node:crypto";
import { ctxFor, makeUser, pg, serviceClient } from "./helpers";
import { processMetaWebhook, type MetaLeadDetails } from "@/server/integrations/meta";
import { processWhatsAppWebhook } from "@/server/integrations/whatsapp";
import { processWebsiteLead, websiteLeadSchema, looksLikeSpam } from "@/server/integrations/website";

const admin = serviceClient();
afterAll(() => pg.end());

function leadgenBody(leadgenId: string) {
  // Shape from Meta's "Webhooks for Leads" reference.
  return {
    object: "page",
    entry: [{ id: "153125381133", time: 1438292065, changes: [{ field: "leadgen", value: {
      leadgen_id: Number(leadgenId), page_id: 123123123, form_id: 12312312312, adgroup_id: 555, ad_id: 777, created_time: 1766640000,
    } }] }],
  };
}

const details = (id: string): MetaLeadDetails => ({
  id, created_time: "2026-12-25T05:00:00+0000", campaign_id: "c-1", campaign_name: "Diwali Silk Sale", adset_id: "555", ad_id: "777", form_id: "12312312312",
  field_data: [
    { name: "full_name", values: ["Anita Rao"] },
    { name: "phone_number", values: ["+91 98450 12345"] },
    { name: "email", values: ["Anita@Example.com"] },
    { name: "what_is_your_budget", values: ["50k-1L"] },
  ],
});

describe("Meta Lead Ads webhook", () => {
  it("creates one attributed, unqualified lead; a replay creates none", async () => {
    const id = String(Date.now()).slice(-9) + "1";
    let fetches = 0;
    const fetchLead = async (lid: string) => { fetches++; return details(lid); };
    const first = await processMetaWebhook(admin, leadgenBody(id), { fetchLead, signatureValid: true });
    expect(first.created).toHaveLength(1);
    const replay = await processMetaWebhook(admin, leadgenBody(id), { fetchLead, signatureValid: true });
    expect(replay.created).toHaveLength(0);
    expect(replay.duplicates).toBe(1);
    expect(fetches).toBe(1);

    const { rows } = await pg.query(`select * from public.leads where external_ref = $1`, [`meta:${id}`]);
    expect(rows).toHaveLength(1);
    const l = rows[0];
    expect(l.original_source).toBe("meta");
    expect(l.status).toBe("new");
    expect(l.qualified_at).toBeNull();
    expect(l.priority).toBe(2);
    expect(l.phone_e164).toBe("+919845012345");
    expect(l.email).toBe("anita@example.com");
    expect(l.campaign_name).toBe("Diwali Silk Sale");
    expect(l.adset_id).toBe("555");
    expect(l.source_metadata.answers).toEqual({ what_is_your_budget: "50k-1L" });
  });

  it("without an access token the event fails visibly and a later retry completes it", async () => {
    const id = String(Date.now()).slice(-9) + "2";
    const r1 = await processMetaWebhook(admin, leadgenBody(id), { fetchLead: null, signatureValid: true });
    expect(r1.failed).toBe(1);
    const ev = await pg.query(`select status, error from public.webhook_events where provider='meta_lead_ads' and external_id=$1`, [id]);
    expect(ev.rows[0].status).toBe("failed");
    expect(ev.rows[0].error).toMatch(/Awaiting credentials/);
    const r2 = await processMetaWebhook(admin, leadgenBody(id), { fetchLead: async (l) => details(l), signatureValid: true });
    expect(r2.created).toHaveLength(1);
    const ev2 = await pg.query(`select status, attempts from public.webhook_events where provider='meta_lead_ads' and external_id=$1`, [id]);
    expect(ev2.rows[0]).toMatchObject({ status: "processed", attempts: 2 });
  });

  it("a lead with no phone or email is held for review, not created", async () => {
    const id = String(Date.now()).slice(-9) + "3";
    const r = await processMetaWebhook(admin, leadgenBody(id), {
      fetchLead: async (l) => ({ id: l, field_data: [{ name: "full_name", values: ["No Contact"] }] }), signatureValid: true,
    });
    expect(r.needsReview).toBe(1);
    expect(r.created).toHaveLength(0);
  });
});

function waBody(msgId: string, userId: string, text: string, opts: { phone?: string } = {}) {
  // Shape from Meta's WhatsApp "Text messages webhook reference".
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "102290129340398", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp",
      metadata: { display_phone_number: "918123031118", phone_number_id: "106540352242922" },
      contacts: [{ profile: { name: "Sheena" }, ...(opts.phone ? { wa_id: opts.phone } : {}), user_id: userId }],
      messages: [{ ...(opts.phone ? { from: opts.phone } : {}), from_user_id: userId, id: msgId, timestamp: "1766640000", type: "text", text: { body: text },
        referral: { source_type: "ad", source_id: "120226305854810726", headline: "Chat with us" } }],
    } }] }],
  };
}

describe("WhatsApp webhook", () => {
  it("stores a message once, unlinked and unreviewed, keyed by business-scoped user id", async () => {
    const msgId = `wamid.${randomUUID()}`;
    const userId = `IN.${Date.now()}`;
    const r = await processWhatsAppWebhook(admin, waBody(msgId, userId, "Hi, need Instagram management", { phone: "919845011111" }), { signatureValid: true });
    expect(r.messages).toBe(1);
    const again = await processWhatsAppWebhook(admin, waBody(msgId, userId, "Hi, need Instagram management", { phone: "919845011111" }), { signatureValid: true });
    expect(again.duplicates).toBe(1);

    const { rows } = await pg.query(
      `select c.classification, c.lead_id, c.phone_e164, v.unread_count, m.referral->>'source_id' as ad
         from whatsapp_contacts c join whatsapp_conversations v on v.contact_id = c.id
         join whatsapp_messages m on m.conversation_id = v.id where c.wa_user_id = $1`, [userId]);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ classification: "unreviewed", lead_id: null, phone_e164: "+919845011111", unread_count: 1, ad: "120226305854810726" });
  });

  it("accepts username-only senders with no phone number", async () => {
    const userId = `IN.${Date.now()}u`;
    const r = await processWhatsAppWebhook(admin, waBody(`wamid.${randomUUID()}`, userId, "hello"), { signatureValid: true });
    expect(r.messages).toBe(1);
    const { rows } = await pg.query(`select wa_id, phone_e164 from whatsapp_contacts where wa_user_id=$1`, [userId]);
    expect(rows[0]).toEqual({ wa_id: null, phone_e164: null });
  });

  it("STOP marks the contact opted out; status updates never go backwards", async () => {
    const userId = `IN.${Date.now()}s`;
    const msgId = `wamid.${randomUUID()}`;
    await processWhatsAppWebhook(admin, waBody(msgId, userId, " stop "), { signatureValid: true });
    const { rows } = await pg.query(`select opted_out, opted_out_at from whatsapp_contacts where wa_user_id=$1`, [userId]);
    expect(rows[0].opted_out).toBe(true);
    expect(rows[0].opted_out_at).not.toBeNull();

    const status = (s: string) => ({ object: "whatsapp_business_account", entry: [{ id: "102290129340398", changes: [{ field: "messages", value: {
      messaging_product: "whatsapp", metadata: { phone_number_id: "106540352242922" }, statuses: [{ id: msgId, status: s, timestamp: "1766640100" }] } }] }] });
    await processWhatsAppWebhook(admin, status("read"), { signatureValid: true });
    await processWhatsAppWebhook(admin, status("delivered"), { signatureValid: true });
    const m = await pg.query(`select status from whatsapp_messages where provider_message_id=$1`, [msgId]);
    expect(m.rows[0].status).toBe("read");
  });

  it("staff see the inbox by permission; finance does not; nobody can insert messages directly", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const fin = await ctxFor(await makeUser("finance"));
    const seen = await bd.supabase.from("whatsapp_conversations").select("id");
    expect(seen.error).toBeNull();
    expect(seen.data!.length).toBeGreaterThan(0);
    const hidden = await fin.supabase.from("whatsapp_conversations").select("id");
    expect(hidden.data).toEqual([]);
    const conv = seen.data![0].id;
    const forged = await bd.supabase.from("whatsapp_messages").insert({ conversation_id: conv, provider_message_id: "x", direction: "outbound", message_type: "text", body: "hi", status: "sent", sent_at: new Date().toISOString() });
    expect(forged.error).not.toBeNull();
  });

  it("classification by a person is stamped and audited", async () => {
    const bd = await ctxFor(await makeUser("business_development"));
    const { rows } = await pg.query(`select id from whatsapp_contacts order by created_at desc limit 1`);
    const upd = await bd.supabase.from("whatsapp_contacts").update({ classification: "prospect" }).eq("id", rows[0].id).select("classified_by").single();
    expect(upd.error).toBeNull();
    expect(upd.data!.classified_by).toBe(bd.user.id);
    const audit = await pg.query(`select 1 from audit_logs where entity_type='whatsapp_contacts' and entity_id=$1`, [rows[0].id]);
    expect(audit.rowCount).toBeGreaterThan(0);
  });
});

describe("website form", () => {
  const valid = { name: "Kiran", phone: "98450 22222", consent: true, utm_source: "instagram", utm_campaign: "bio-link", message: "Need a website" };

  it("requires consent and a phone or email", () => {
    expect(websiteLeadSchema.safeParse({ ...valid, consent: false }).success).toBe(false);
    expect(websiteLeadSchema.safeParse({ name: "Kiran", consent: true }).success).toBe(false);
    expect(websiteLeadSchema.safeParse(valid).success).toBe(true);
  });

  it("flags honeypot and instant submissions as spam", () => {
    const d = websiteLeadSchema.parse({ ...valid, rendered_at: Date.now() });
    expect(looksLikeSpam(d)).toBe("too_fast");
    expect(websiteLeadSchema.safeParse({ ...valid, website: "http://spam" }).success).toBe(false);
  });

  it("creates a website lead with consent and UTMs, once per submission id", async () => {
    const sid = randomUUID();
    const d = websiteLeadSchema.parse({ ...valid, submission_id: sid });
    const r1 = await processWebsiteLead(admin, d, { externalId: sid });
    const r2 = await processWebsiteLead(admin, d, { externalId: sid });
    expect(r1.duplicate).toBe(false);
    expect(r2.duplicate).toBe(true);
    const { rows } = await pg.query(`select original_source, consent_marketing, utm_campaign, status from leads where external_ref=$1`, [`web:${sid}`]);
    expect(rows).toEqual([{ original_source: "website", consent_marketing: true, utm_campaign: "bio-link", status: "new" }]);
  });
});
