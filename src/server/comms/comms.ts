import "server-only";
import type { z } from "zod";
import { AppError } from "@/lib/result";
import { can, require, requireStaff, unwrap, type Ctx } from "@/server/context";
import { getAgreement } from "@/server/clients/clients";
import { getOrgProfile, quotationPdfData } from "@/server/sales/sales";
import { invoicePdfData } from "@/server/finance/finance";
import { renderAgreementPdf, renderInvoicePdf, renderQuotationPdf } from "@/server/pdf/documents";
import { GMAIL_REQUIRED, missing, sendGmail, sendWhatsAppText, WHATSAPP_SEND_REQUIRED, type Attachment, type SendOutcome } from "./providers";
import type { attachmentSchema, decisionSchema, emailDraftSchema, templateSchema, whatsappDraftSchema } from "./schemas";

export interface DraftRow {
  id: string; channel: "email" | "whatsapp"; purpose: string | null; client_id: string | null; engagement_id: string | null; wa_conversation_id: string | null;
  to_addresses: string[]; cc_addresses: string[]; bcc_addresses: string[]; subject: string | null; body: string; status: string; content_hash: string;
  approved_by: string | null; approved_at: string | null; sent_at: string | null; provider: string | null; provider_message_id: string | null; provider_status: string | null;
  last_error: string | null; created_by: string; created_at: string; updated_at: string;
}
const DRAFT_COLS = "id,channel,purpose,client_id,engagement_id,wa_conversation_id,to_addresses,cc_addresses,bcc_addresses,subject,body,status,content_hash,approved_by,approved_at,sent_at,provider,provider_message_id,provider_status,last_error,created_by,created_at,updated_at";

export function senderStatus() {
  return { gmail: missing(GMAIL_REQUIRED) as string[], whatsapp: missing(WHATSAPP_SEND_REQUIRED) as string[] };
}

export async function listDrafts(ctx: Ctx, f: { status?: string; clientId?: string } = {}) {
  requireStaff(ctx);
  let q = ctx.supabase.from("email_drafts").select(`${DRAFT_COLS},clients(display_name)`).order("updated_at", { ascending: false }).limit(300);
  if (f.status === "open") q = q.in("status", ["draft", "pending_approval", "approved", "failed"]);
  else if (f.status) q = q.eq("status", f.status);
  if (f.clientId) q = q.eq("client_id", f.clientId);
  return unwrap(await q) as unknown as (DraftRow & { clients: { display_name: string } | null })[];
}

export async function getDraft(ctx: Ctx, id: string) {
  requireStaff(ctx);
  const d = unwrap(await ctx.supabase.from("email_drafts").select(`${DRAFT_COLS},clients(display_name)`).eq("id", id).maybeSingle()) as (DraftRow & { clients: { display_name: string } | null }) | null;
  if (!d) throw new AppError("not_found", "Message not found.");
  const [attachments, approvals, logs, people] = await Promise.all([
    ctx.supabase.from("email_attachments").select("id,kind,ref_id,label").eq("draft_id", id).order("kind"),
    ctx.supabase.from("communication_approvals").select("id,decision,note,decided_by,decided_at").eq("draft_id", id).order("decided_at", { ascending: false }),
    ctx.supabase.from("notification_logs").select("id,provider,outcome,provider_message_id,error,attempted_at").eq("draft_id", id).order("attempted_at", { ascending: false }),
    ctx.supabase.from("profiles").select("id,full_name"),
  ]);
  const names = new Map((unwrap(people) as { id: string; full_name: string }[]).map((p) => [p.id, p.full_name]));
  return {
    draft: d,
    attachments: unwrap(attachments) as { id: string; kind: string; ref_id: string; label: string }[],
    approvals: (unwrap(approvals) as { id: string; decision: string; note: string | null; decided_by: string; decided_at: string }[]).map((a) => ({ ...a, by: names.get(a.decided_by) ?? "" })),
    logs: unwrap(logs) as { id: string; provider: string; outcome: string; provider_message_id: string | null; error: string | null; attempted_at: string }[],
    createdBy: names.get(d.created_by) ?? "",
    approvedBy: d.approved_by ? names.get(d.approved_by) ?? "" : null,
  };
}

/** Documents that can go with a message for this client: approved quotations, live agreements, issued invoices. */
export async function attachableDocuments(ctx: Ctx, clientId: string | null) {
  if (!clientId) return [];
  const client = unwrap(await ctx.supabase.from("clients").select("source_quotation_id").eq("id", clientId).maybeSingle()) as { source_quotation_id: string | null } | null;
  const [agreements, invoices, quotes] = await Promise.all([
    can(ctx, "agreements.read") ? ctx.supabase.from("agreements").select("id,number,title,status").eq("client_id", clientId).neq("status", "void") : Promise.resolve({ data: [], error: null }),
    can(ctx, "finance.read") ? ctx.supabase.from("invoices").select("id,number,status").eq("client_id", clientId).in("status", ["issued", "partially_paid", "paid"]) : Promise.resolve({ data: [], error: null }),
    client?.source_quotation_id && can(ctx, "sales.read") ? ctx.supabase.from("quotations").select("id,number,version,status").eq("id", client.source_quotation_id) : Promise.resolve({ data: [], error: null }),
  ]);
  return [
    ...(unwrap(quotes) as { id: string; number: string | null; version: number }[]).map((q) => ({ kind: "quotation" as const, ref_id: q.id, label: `Quotation ${q.number ?? ""} v${q.version}`.trim() })),
    ...(unwrap(agreements) as { id: string; number: string | null; title: string }[]).map((a) => ({ kind: "agreement" as const, ref_id: a.id, label: `${a.title}${a.number ? ` ${a.number}` : ""}` })),
    ...(unwrap(invoices) as { id: string; number: string }[]).map((i) => ({ kind: "invoice" as const, ref_id: i.id, label: `Invoice ${i.number}` })),
  ];
}

export async function saveEmailDraft(ctx: Ctx, d: z.infer<typeof emailDraftSchema>) {
  require(ctx, "comms.draft");
  const row = { purpose: d.purpose, template_id: d.template_id, client_id: d.client_id, engagement_id: d.engagement_id,
    to_addresses: d.to, cc_addresses: d.cc, bcc_addresses: d.bcc, subject: d.subject, body: d.body };
  if (d.id) return unwrap(await ctx.supabase.from("email_drafts").update(row).eq("id", d.id).select("id,status").single()) as { id: string; status: string };
  return unwrap(await ctx.supabase.from("email_drafts").insert({ ...row, channel: "email", created_by: ctx.user.id }).select("id,status").single()) as { id: string; status: string };
}
export async function draftWhatsAppReply(ctx: Ctx, d: z.infer<typeof whatsappDraftSchema>) {
  require(ctx, "comms.draft", "messaging.read");
  return unwrap(await ctx.supabase.from("email_drafts").insert({ channel: "whatsapp", wa_conversation_id: d.conversation_id, body: d.body, created_by: ctx.user.id }).select("id").single()) as { id: string };
}
export async function addAttachment(ctx: Ctx, d: z.infer<typeof attachmentSchema>) {
  require(ctx, "comms.draft");
  unwrap(await ctx.supabase.from("email_attachments").insert(d).select("id").single());
}
export async function removeAttachment(ctx: Ctx, id: string) {
  require(ctx, "comms.draft");
  unwrap(await ctx.supabase.from("email_attachments").delete().eq("id", id).select("id"));
}
export async function submitDraft(ctx: Ctx, id: string) {
  require(ctx, "comms.draft");
  unwrap(await ctx.supabase.rpc("submit_draft", { p_id: id }));
}
export async function decideDraft(ctx: Ctx, d: z.infer<typeof decisionSchema>) {
  require(ctx, "comms.approve");
  unwrap(await ctx.supabase.rpc("decide_draft", { p_id: d.id, p_approve: d.approve, p_note: d.note ?? null, p_seen_hash: d.seen_hash }));
}
export async function cancelDraft(ctx: Ctx, id: string) {
  requireStaff(ctx);
  unwrap(await ctx.supabase.rpc("cancel_draft", { p_id: id }));
}

interface Claim {
  id: string; channel: "email" | "whatsapp"; to: string[]; cc: string[]; bcc: string[]; subject: string | null; body: string;
  wa_to: { wa_id: string | null; user_id: string } | null; attachments: { kind: "quotation" | "agreement" | "invoice"; ref_id: string; label: string }[];
}

async function renderAttachments(ctx: Ctx, list: Claim["attachments"]): Promise<Attachment[]> {
  if (!list.length) return [];
  const org = await getOrgProfile(ctx);
  const safe = (s: string) => s.replace(/[^A-Za-z0-9-]+/g, "_").replace(/^_|_$/g, "");
  return Promise.all(list.map(async (a) => {
    if (a.kind === "quotation") {
      const q = await quotationPdfData(ctx, a.ref_id);
      return { filename: `Quotation_${safe(q.number ?? `v${q.version}`)}.pdf`, contentType: "application/pdf", bytes: await renderQuotationPdf(org, q) };
    }
    if (a.kind === "agreement") {
      const { a: ag } = await getAgreement(ctx, a.ref_id);
      const bytes = await renderAgreementPdf(org, { title: ag.title, number: ag.number, status: ag.status, body: ag.body, client: ag.client.legal_name ?? ag.client.display_name, sha256: ag.content_sha256 });
      return { filename: `${safe(ag.title)}${ag.number ? `_${safe(ag.number)}` : ""}.pdf`, contentType: "application/pdf", bytes };
    }
    const inv = await invoicePdfData(ctx, a.ref_id);
    return { filename: `Invoice_${safe(inv.number ?? "draft")}.pdf`, contentType: "application/pdf", bytes: await renderInvoicePdf(org, inv) };
  }));
}

/**
 * Send an approved message. The database re-checks the approval hash and (WhatsApp) the 24-hour
 * window when the send is claimed. Missing credentials release the claim: nothing is sent and the
 * approval stays. Only the provider's message id makes a message "sent".
 */
export async function sendDraft(ctx: Ctx, id: string, fetchImpl: typeof fetch = fetch) {
  require(ctx, "comms.send");
  const claim = unwrap(await ctx.supabase.rpc("claim_send", { p_id: id })) as Claim;
  const provider = claim.channel === "email" ? "gmail" : "whatsapp";
  const absent = claim.channel === "email" ? missing(GMAIL_REQUIRED) : missing(WHATSAPP_SEND_REQUIRED);
  if (absent.length) {
    const reason = `Awaiting credentials (${absent.join(", ")}). Nothing was sent.`;
    unwrap(await ctx.supabase.rpc("release_send", { p_id: id, p_provider: provider, p_reason: reason }));
    throw new AppError("rule_violation", reason);
  }
  let outcome: SendOutcome;
  try {
    if (claim.channel === "email") {
      const attachments = await renderAttachments(ctx, claim.attachments);
      outcome = await sendGmail({ to: claim.to, cc: claim.cc, bcc: claim.bcc, subject: claim.subject ?? "", body: claim.body, attachments }, fetchImpl);
    } else {
      if (!claim.wa_to) throw new Error("The WhatsApp contact is missing.");
      outcome = await sendWhatsAppText(claim.wa_to, claim.body, fetchImpl);
    }
  } catch (e) {
    outcome = { accepted: false, error: (e as Error).message.slice(0, 500) };
  }
  unwrap(await ctx.supabase.rpc("record_send_result", {
    p_id: id, p_provider: provider, p_accepted: outcome.accepted,
    p_provider_message_id: outcome.accepted ? outcome.providerMessageId : null, p_error: outcome.accepted ? null : outcome.error,
  }));
  if (!outcome.accepted) throw new AppError("rule_violation", `${outcome.error} The message is marked failed and can be retried.`);
  return { providerMessageId: outcome.providerMessageId };
}

// ---------------------------------------------------------------- templates
export async function listTemplates(ctx: Ctx) {
  require(ctx, "comms.draft");
  return unwrap(await ctx.supabase.from("email_templates").select("id,purpose,name,subject,body,active,updated_at").order("purpose").order("name")) as
    { id: string; purpose: string; name: string; subject: string; body: string; active: boolean; updated_at: string }[];
}
export async function saveTemplate(ctx: Ctx, d: z.infer<typeof templateSchema> & { id?: string | null }) {
  require(ctx, "comms.approve");
  const { id, ...row } = d;
  if (id) unwrap(await ctx.supabase.from("email_templates").update(row).eq("id", id).select("id").single());
  else unwrap(await ctx.supabase.from("email_templates").insert(row).select("id").single());
}
export async function setTemplateActive(ctx: Ctx, id: string, active: boolean) {
  require(ctx, "comms.approve");
  unwrap(await ctx.supabase.from("email_templates").update({ active }).eq("id", id).select("id").single());
}

// ---------------------------------------------------------------- notifications
export async function myNotifications(ctx: Ctx, limit = 50) {
  return unwrap(await ctx.supabase.from("notifications").select("id,kind,title,link,read_at,created_at").order("created_at", { ascending: false }).limit(limit)) as
    { id: string; kind: string; title: string; link: string | null; read_at: string | null; created_at: string }[];
}
export async function unreadCount(ctx: Ctx) {
  const r = await ctx.supabase.from("notifications").select("id", { count: "exact", head: true }).is("read_at", null);
  return r.count ?? 0;
}
export async function markRead(ctx: Ctx, ids: string[] | "all") {
  let q = ctx.supabase.from("notifications").update({ read_at: new Date().toISOString() }).is("read_at", null);
  if (ids !== "all") q = q.in("id", ids);
  unwrap(await q.select("id"));
}
export async function runNotificationJob(ctx: Ctx) {
  require(ctx, "settings.manage");
  return { created: unwrap(await ctx.supabase.rpc("generate_notifications")) as number };
}
export async function listPolicies(ctx: Ctx) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("notification_policies").select("kind,in_app,email").order("kind")) as { kind: string; in_app: boolean; email: boolean }[];
}
export async function setPolicy(ctx: Ctx, kind: string, in_app: boolean) {
  require(ctx, "settings.manage");
  unwrap(await ctx.supabase.from("notification_policies").update({ in_app, updated_by: ctx.user.id, updated_at: new Date().toISOString() }).eq("kind", kind).select("kind").single());
}
