import "server-only";
import { z } from "zod";
import { AppError } from "@/lib/result";
import { require, requireStaff, unwrap, type Ctx } from "@/server/context";
import { createLead } from "@/server/crm/leads";

export const CLASSIFICATIONS = ["unreviewed", "prospect", "client", "vendor", "spam", "personal"] as const;
export type Classification = (typeof CLASSIFICATIONS)[number];

export interface ConversationRow {
  id: string;
  unread_count: number;
  last_message_at: string | null;
  last_message_preview: string | null;
  assigned_to: string | null;
  closed_at: string | null;
  contact: {
    id: string; profile_name: string | null; username: string | null; phone_e164: string | null;
    classification: Classification; lead_id: string | null; opted_out: boolean;
  };
}

const CONV_SELECT =
  "id,unread_count,last_message_at,last_message_preview,assigned_to,closed_at,contact:whatsapp_contacts!inner(id,profile_name,username,phone_e164,classification,lead_id,opted_out)";

export async function listConversations(ctx: Ctx, f: { view?: "all" | "unread" | "mine" | "unreviewed" } = {}) {
  requireStaff(ctx);
  require(ctx, "messaging.read");
  let q = ctx.supabase.from("whatsapp_conversations").select(CONV_SELECT).order("last_message_at", { ascending: false, nullsFirst: false }).limit(200);
  if (f.view === "unread") q = q.gt("unread_count", 0);
  if (f.view === "mine") q = q.eq("assigned_to", ctx.user.id);
  if (f.view === "unreviewed") q = q.eq("contact.classification", "unreviewed");
  return unwrap(await q) as unknown as ConversationRow[];
}

export async function getConversation(ctx: Ctx, id: string) {
  requireStaff(ctx);
  require(ctx, "messaging.read");
  const conv = unwrap(await ctx.supabase.from("whatsapp_conversations").select(CONV_SELECT).eq("id", id).maybeSingle()) as unknown as ConversationRow | null;
  if (!conv) throw new AppError("not_found", "Conversation not found.");
  const messages = unwrap(
    await ctx.supabase.from("whatsapp_messages")
      .select("id,direction,message_type,body,media,referral,status,sent_at")
      .eq("conversation_id", id).order("sent_at").limit(500),
  ) as { id: string; direction: "inbound" | "outbound"; message_type: string; body: string | null; media: Record<string, unknown> | null; referral: Record<string, unknown> | null; status: string; sent_at: string }[];
  // Suggestions only: same phone number in leads the user can see. A person decides.
  let matches: { id: string; contact_name: string | null; company_name: string | null; status: string }[] = [];
  if (!conv.contact.lead_id && conv.contact.phone_e164) {
    matches = unwrap(
      await ctx.supabase.from("leads").select("id,contact_name,company_name,status")
        .eq("phone_e164", conv.contact.phone_e164).is("merged_into_id", null).limit(5),
    ) as typeof matches;
  }
  return { conv, messages, matches };
}

export async function markRead(ctx: Ctx, id: string) {
  require(ctx, "messaging.manage");
  unwrap(await ctx.supabase.from("whatsapp_conversations").update({ unread_count: 0 }).eq("id", id).select("id"));
}

export async function assignConversation(ctx: Ctx, id: string, userId: string | null) {
  require(ctx, "messaging.manage");
  unwrap(await ctx.supabase.from("whatsapp_conversations").update({ assigned_to: userId }).eq("id", id).select("id"));
}

export async function classifyContact(ctx: Ctx, contactId: string, classification: Classification) {
  require(ctx, "messaging.manage");
  unwrap(await ctx.supabase.from("whatsapp_contacts").update({ classification }).eq("id", contactId).select("id"));
}

export async function setOptOut(ctx: Ctx, contactId: string, optedOut: boolean) {
  require(ctx, "messaging.manage");
  unwrap(await ctx.supabase.from("whatsapp_contacts").update({ opted_out: optedOut }).eq("id", contactId).select("id"));
}

/** Link after a person has reviewed the match. The lead must be visible to them. */
export async function linkContactToLead(ctx: Ctx, contactId: string, leadId: string) {
  require(ctx, "messaging.manage");
  require(ctx, "leads.write");
  const lead = unwrap(await ctx.supabase.from("leads").select("id").eq("id", leadId).maybeSingle());
  if (!lead) throw new AppError("not_found", "Lead not found or not visible to you.");
  unwrap(await ctx.supabase.from("whatsapp_contacts").update({ lead_id: leadId, classification: "prospect" }).eq("id", contactId).select("id"));
}

export const createLeadFromContactSchema = z.object({ contactId: z.uuid(), contact_name: z.string().trim().max(200).optional(), requirement: z.string().trim().max(4000).optional() });

/** A person creates the lead; source is WhatsApp, with ad referral detail when present. Never qualified here. */
export async function createLeadFromContact(ctx: Ctx, input: z.infer<typeof createLeadFromContactSchema>) {
  require(ctx, "messaging.manage");
  const contact = unwrap(
    await ctx.supabase.from("whatsapp_contacts").select("id,profile_name,phone_e164,lead_id").eq("id", input.contactId).single(),
  ) as { id: string; profile_name: string | null; phone_e164: string | null; lead_id: string | null };
  if (contact.lead_id) throw new AppError("conflict", "This contact is already linked to a lead.");
  const firstAd = unwrap(
    await ctx.supabase.from("whatsapp_messages").select("referral,whatsapp_conversations!inner(contact_id)")
      .eq("whatsapp_conversations.contact_id", contact.id).not("referral", "is", null).order("sent_at").limit(1),
  ) as { referral: Record<string, string> | null }[];
  const ref = firstAd[0]?.referral;
  const lead = await createLead(ctx, {
    contact_name: input.contact_name || contact.profile_name || undefined,
    phone: contact.phone_e164 ?? undefined,
    source: "whatsapp",
    source_detail: ref ? `Click-to-WhatsApp ad${ref.headline ? `: ${ref.headline}` : ""}` : "WhatsApp inbound",
    requirement: input.requirement,
    tags: [],
    consent_marketing: false,
    default_country: "IN",
  });
  unwrap(await ctx.supabase.from("whatsapp_contacts").update({ lead_id: lead.id, classification: "prospect" }).eq("id", contact.id).select("id"));
  return lead;
}
