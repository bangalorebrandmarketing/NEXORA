import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { normalizePhone } from "@/lib/phone";
import { claimEvent, finishEvent, touchConnection } from "./ingest";

// WhatsApp Cloud API "messages" webhook, per Meta's text/status references.
// Users are identified by the business-scoped user id (contacts[].user_id,
// messages[].from_user_id); wa_id/from are omitted for username-only users.
const contactSchema = z.object({
  profile: z.object({ name: z.string().optional(), username: z.string().optional() }).partial().optional(),
  wa_id: z.string().optional(),
  user_id: z.string().optional(),
});
const messageSchema = z
  .object({
    id: z.string().min(1),
    from: z.string().optional(),
    from_user_id: z.string().optional(),
    timestamp: z.string(),
    type: z.string(),
    text: z.object({ body: z.string() }).optional(),
    context: z.record(z.string(), z.unknown()).optional(),
    referral: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();
const statusSchema = z
  .object({
    id: z.string().min(1),
    status: z.enum(["sent", "delivered", "read", "played", "failed"]),
    timestamp: z.string(),
    errors: z.array(z.unknown()).optional(),
  })
  .passthrough();
const valueSchema = z.object({
  messaging_product: z.literal("whatsapp"),
  metadata: z.object({ display_phone_number: z.string().optional(), phone_number_id: z.string() }),
  contacts: z.array(contactSchema).optional(),
  messages: z.array(messageSchema).optional(),
  statuses: z.array(statusSchema).optional(),
});
const bodySchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(z.object({ id: z.string(), changes: z.array(z.object({ field: z.string(), value: z.unknown() })) })),
});

const MEDIA_TYPES = new Set(["image", "video", "audio", "document", "sticker"]);
const OPT_OUT = /^\s*(stop|unsubscribe)\s*$/i;

function unixToIso(ts: string) {
  const n = Number(ts);
  return Number.isFinite(n) ? new Date(n * 1000).toISOString() : new Date().toISOString();
}

export interface WaResult {
  messages: number;
  duplicates: number;
  statuses: number;
  optOuts: number;
}

/**
 * Store verified inbound messages and delivery/read updates. Never creates or
 * links a lead: a person reviews the conversation, classifies the sender and
 * links or creates the lead. A message saying only STOP/UNSUBSCRIBE marks the
 * contact opted out (the safe direction; staff can review it).
 */
export async function processWhatsAppWebhook(
  admin: SupabaseClient,
  body: unknown,
  opts: { signatureValid: boolean },
): Promise<WaResult> {
  const res: WaResult = { messages: 0, duplicates: 0, statuses: 0, optOuts: 0 };
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return res;

  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "messages") continue;
      const v = valueSchema.safeParse(change.value);
      if (!v.success) continue;
      const value = v.data;
      const accountId = await upsertAccount(admin, entry.id, value.metadata.phone_number_id, value.metadata.display_phone_number);

      for (const msg of value.messages ?? []) {
        const userId = msg.from_user_id ?? msg.from;
        if (!userId) continue;
        const claim = await claimEvent(admin, {
          provider: "whatsapp",
          externalId: msg.id,
          eventType: `message.${msg.type}`,
          signatureValid: opts.signatureValid,
          payload: { metadata: value.metadata, message: msg },
        });
        if (claim.duplicate) {
          res.duplicates++;
          continue;
        }
        try {
          const contactInfo =
            value.contacts?.find((c) => (c.user_id ?? c.wa_id) === userId) ?? value.contacts?.[0];
          const contactId = await upsertContact(admin, accountId, userId, msg.from ?? contactInfo?.wa_id, contactInfo);
          const conversationId = await ensureConversation(admin, contactId);
          const media = MEDIA_TYPES.has(msg.type) ? pickMedia(msg as Record<string, unknown>) : null;
          const body = msg.text?.body ?? (typeof (msg as Record<string, unknown>).caption === "string" ? String((msg as Record<string, unknown>).caption) : null);
          const ins = await admin.from("whatsapp_messages").insert({
            conversation_id: conversationId,
            provider_message_id: msg.id,
            direction: "inbound",
            message_type: msg.type,
            body,
            media,
            referral: msg.referral ?? null,
            context: msg.context ?? null,
            status: "received",
            sent_at: unixToIso(msg.timestamp),
          });
          if (ins.error && ins.error.code !== "23505") throw new Error(ins.error.message);
          if (body && OPT_OUT.test(body)) {
            await admin.from("whatsapp_contacts").update({ opted_out: true }).eq("id", contactId);
            res.optOuts++;
          }
          await finishEvent(admin, claim.id, { status: "processed" });
          res.messages++;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          await finishEvent(admin, claim.id, { status: "failed", error: message.slice(0, 500) });
          await touchConnection(admin, "whatsapp", message);
          throw err;
        }
      }

      for (const st of value.statuses ?? []) {
        const upd = await admin
          .from("whatsapp_messages")
          .update({ status: st.status, status_at: unixToIso(st.timestamp), errors: st.errors ?? null })
          .eq("provider_message_id", st.id)
          .select("id");
        if (!upd.error && upd.data.length) res.statuses++;
      }
    }
  }
  await touchConnection(admin, "whatsapp");
  return res;
}

function pickMedia(msg: Record<string, unknown>) {
  const m = msg[String(msg.type)] as Record<string, unknown> | undefined;
  if (!m) return null;
  // Keep only provider metadata. Download into private Storage happens later,
  // server-side, with the access token; until then no file is stored.
  return {
    provider_media_id: m.id ?? null,
    mime_type: m.mime_type ?? null,
    sha256: m.sha256 ?? null,
    filename: m.filename ?? null,
    storage_path: null,
  };
}

async function upsertAccount(admin: SupabaseClient, wabaId: string, phoneNumberId: string, display?: string) {
  const r = await admin
    .from("whatsapp_accounts")
    .upsert(
      { business_account_id: wabaId, phone_number_id: phoneNumberId, display_phone_number: display ?? null },
      { onConflict: "phone_number_id" },
    )
    .select("id")
    .single();
  if (r.error) throw new Error(`whatsapp account upsert failed: ${r.error.message}`);
  return r.data.id as string;
}

async function upsertContact(
  admin: SupabaseClient,
  accountId: string,
  waUserId: string,
  waId: string | undefined,
  info?: z.infer<typeof contactSchema>,
) {
  const phone = waId ? normalizePhone(waId.startsWith("+") ? waId : `+${waId}`) : null;
  const existing = await admin
    .from("whatsapp_contacts")
    .select("id")
    .eq("account_id", accountId)
    .eq("wa_user_id", waUserId)
    .maybeSingle();
  if (existing.error) throw new Error(existing.error.message);
  if (existing.data) {
    const patch: Record<string, unknown> = {};
    if (info?.profile?.name) patch.profile_name = info.profile.name;
    if (info?.profile?.username) patch.username = info.profile.username;
    if (waId) {
      patch.wa_id = waId;
      patch.phone_e164 = phone;
    }
    if (Object.keys(patch).length) await admin.from("whatsapp_contacts").update(patch).eq("id", existing.data.id);
    return existing.data.id as string;
  }
  const ins = await admin
    .from("whatsapp_contacts")
    .insert({
      account_id: accountId,
      wa_user_id: waUserId,
      wa_id: waId ?? null,
      phone_e164: phone,
      profile_name: info?.profile?.name ?? null,
      username: info?.profile?.username ?? null,
    })
    .select("id")
    .single();
  if (ins.error) {
    if (ins.error.code === "23505") return upsertContact(admin, accountId, waUserId, waId, info);
    throw new Error(ins.error.message);
  }
  return ins.data.id as string;
}

async function ensureConversation(admin: SupabaseClient, contactId: string) {
  const r = await admin
    .from("whatsapp_conversations")
    .upsert({ contact_id: contactId }, { onConflict: "contact_id", ignoreDuplicates: true })
    .select("id");
  if (r.error) throw new Error(r.error.message);
  if (r.data.length) return r.data[0].id as string;
  const e = await admin.from("whatsapp_conversations").select("id").eq("contact_id", contactId).single();
  if (e.error) throw new Error(e.error.message);
  return e.data.id as string;
}
