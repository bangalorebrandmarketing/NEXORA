import "server-only";
import { createHash } from "node:crypto";
import type { z } from "zod";
import { AppError } from "@/lib/result";
import { require, requireStaff, unwrap, type Ctx } from "@/server/context";
import { getOrgProfile } from "@/server/sales/sales";
import { mergeValues, renderTemplate, unresolved, type MergeData } from "./merge";
import type {
  agreementBodySchema, agreementCreateSchema, clientProfileSchema, contactSchema, itemAnswerSchema, itemReviewSchema,
  signatureRecordSchema, signatureRequestSchema, templateSchema,
} from "./schemas";

export const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest("hex");

// Clients ---------------------------------------------------------------------
export interface ClientRow {
  id: string; display_name: string; legal_name: string | null; status: string; entity_type: string | null; gst_registered: boolean | null;
  gstin: string | null; pan: string | null; po_required: boolean; billing_address: string | null; website: string | null; social_links: string | null;
  account_manager_id: string | null; source_quotation_id: string | null; lead_id: string | null; created_at: string;
}
export interface ContactRow { id: string; full_name: string; designation: string | null; email: string | null; phone_e164: string | null; is_signatory: boolean; is_billing: boolean; is_primary: boolean }
export interface ItemRow { id: string; template_key: string | null; label: string; help: string | null; kind: string; required: boolean; client_visible: boolean; status: string; value_text: string | null; review_note: string | null; submitted_at: string | null; reviewed_at: string | null; position: number }
export interface AgreementRow { id: string; kind: string; title: string; number: string | null; status: string; approved_at: string | null; signed_at: string | null; created_at: string }

export async function convertToClient(ctx: Ctx, quotationId: string) {
  require(ctx, "sales.write");
  return { id: unwrap(await ctx.supabase.rpc("convert_to_client", { p_quotation_id: quotationId })) as string };
}

export async function listClients(ctx: Ctx) {
  requireStaff(ctx);
  const rows = unwrap(await ctx.supabase.from("clients").select("id,display_name,legal_name,status,entity_type,created_at,account_manager_id").order("created_at", { ascending: false }).limit(500)) as
    Pick<ClientRow, "id" | "display_name" | "legal_name" | "status" | "entity_type" | "created_at" | "account_manager_id">[];
  const ids = [...new Set(rows.map((r) => r.account_manager_id).filter(Boolean))] as string[];
  const people = ids.length ? (unwrap(await ctx.supabase.from("profiles").select("id,full_name").in("id", ids)) as { id: string; full_name: string }[]) : [];
  return rows.map((r) => ({ ...r, account_manager: people.find((p) => p.id === r.account_manager_id)?.full_name ?? null }));
}

export async function getClient(ctx: Ctx, id: string) {
  requireStaff(ctx);
  const client = unwrap(await ctx.supabase.from("clients").select("*").eq("id", id).maybeSingle()) as ClientRow | null;
  if (!client) throw new AppError("not_found", "Client not found.");
  const [contacts, checklist, agreements] = await Promise.all([
    ctx.supabase.from("client_contacts").select("id,full_name,designation,email,phone_e164,is_signatory,is_billing,is_primary").eq("client_id", id).is("archived_at", null).order("created_at"),
    ctx.supabase.from("onboarding_checklists").select("id,status,created_at,completed_at").eq("client_id", id).order("created_at", { ascending: false }).limit(1),
    ctx.user.permissions.has("agreements.read")
      ? ctx.supabase.from("agreements").select("id,kind,title,number,status,approved_at,signed_at,created_at").eq("client_id", id).order("created_at", { ascending: false })
      : Promise.resolve({ data: [], error: null }),
  ]);
  const cl = (unwrap(checklist) as { id: string; status: string; created_at: string; completed_at: string | null }[])[0] ?? null;
  const items = cl ? (unwrap(await ctx.supabase.from("onboarding_items").select("id,template_key,label,help,kind,required,client_visible,status,value_text,review_note,submitted_at,reviewed_at,position").eq("checklist_id", cl.id).order("position")) as ItemRow[]) : [];
  return { client, contacts: unwrap(contacts) as ContactRow[], checklist: cl, items, agreements: unwrap(agreements) as AgreementRow[] };
}

export async function updateClientProfile(ctx: Ctx, d: z.infer<typeof clientProfileSchema>) {
  requireStaff(ctx);
  if (!ctx.user.permissions.has("clients.write") && !ctx.user.permissions.has("onboarding.manage")) throw new AppError("forbidden", "You do not have permission to do this.");
  const { id, ...rest } = d;
  unwrap(await ctx.supabase.from("clients").update({ ...rest, legal_name: rest.legal_name ?? null, billing_address: rest.billing_address ?? null, social_links: rest.social_links ?? null }).eq("id", id).select("id").single());
}

export async function addContact(ctx: Ctx, d: z.infer<typeof contactSchema>) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("client_contacts").insert({ ...d, designation: d.designation ?? null, created_by: ctx.user.id }).select("id").single());
}

export async function generateChecklist(ctx: Ctx, clientId: string) {
  require(ctx, "onboarding.manage");
  return { id: unwrap(await ctx.supabase.rpc("generate_onboarding_checklist", { p_client_id: clientId })) as string };
}

/** Staff or the client's own portal user records an answer. */
export async function answerItem(ctx: Ctx, d: z.infer<typeof itemAnswerSchema>) {
  unwrap(await ctx.supabase.from("onboarding_items").update({ value_text: d.value_text, status: "submitted" }).eq("id", d.id).select("id").single());
}

export async function reviewItem(ctx: Ctx, d: z.infer<typeof itemReviewSchema>) {
  require(ctx, "onboarding.manage");
  requireStaff(ctx);
  unwrap(await ctx.supabase.from("onboarding_items").update({ status: d.status, review_note: d.review_note ?? null }).eq("id", d.id).select("id").single());
}

export async function completeChecklist(ctx: Ctx, checklistId: string) {
  require(ctx, "onboarding.manage");
  const items = unwrap(await ctx.supabase.from("onboarding_items").select("required,status").eq("checklist_id", checklistId)) as { required: boolean; status: string }[];
  const open = items.filter((i) => i.required && !["verified", "not_applicable"].includes(i.status)).length;
  if (open) throw new AppError("rule_violation", `${open} required item(s) are not verified yet.`);
  unwrap(await ctx.supabase.from("onboarding_checklists").update({ status: "complete", completed_at: new Date().toISOString() }).eq("id", checklistId).select("id").single());
}

// Templates -----------------------------------------------------------------------
export interface TemplateRow { id: string; kind: string; name: string; version: number; body: string; status: string; notes: string | null; activated_at: string | null; created_at: string }
export async function listTemplates(ctx: Ctx) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("document_templates").select("id,kind,name,version,body,status,notes,activated_at,created_at").order("kind").order("name").order("version", { ascending: false })) as TemplateRow[];
}
export async function createTemplate(ctx: Ctx, d: z.infer<typeof templateSchema>) {
  require(ctx, "templates.manage");
  const prev = unwrap(await ctx.supabase.from("document_templates").select("version").eq("kind", d.kind).eq("name", d.name).order("version", { ascending: false }).limit(1)) as { version: number }[];
  return unwrap(await ctx.supabase.from("document_templates").insert({ ...d, notes: d.notes ?? null, version: (prev[0]?.version ?? 0) + 1, created_by: ctx.user.id }).select("id").single()) as { id: string };
}
export async function setTemplateStatus(ctx: Ctx, id: string, status: "active" | "retired") {
  require(ctx, "templates.manage");
  unwrap(await ctx.supabase.from("document_templates").update({ status }).eq("id", id).select("id").single());
}
export async function updateTemplateBody(ctx: Ctx, id: string, body: string) {
  require(ctx, "templates.manage");
  unwrap(await ctx.supabase.from("document_templates").update({ body }).eq("id", id).eq("status", "draft").select("id").single());
}

// Agreements ------------------------------------------------------------------------
async function mergeDataFor(ctx: Ctx, client: ClientRow): Promise<MergeData> {
  if (!client.source_quotation_id) throw new AppError("rule_violation", "This client has no accepted quotation to base an agreement on.");
  const [org, q, signatory] = await Promise.all([
    getOrgProfile(ctx),
    ctx.supabase.from("quotations").select("number,currency,status,snapshot").eq("id", client.source_quotation_id).single().then(unwrap) as Promise<{ number: string | null; currency: string; status: string; snapshot: Record<string, unknown> | null }>,
    ctx.supabase.from("client_contacts").select("full_name,designation").eq("client_id", client.id).eq("is_signatory", true).is("archived_at", null).limit(1).then(unwrap) as Promise<{ full_name: string; designation: string | null }[]>,
  ]);
  if (q.status !== "accepted" || !q.snapshot) throw new AppError("rule_violation", "The quotation is not accepted.");
  const s = q.snapshot as unknown as MergeData["quotation"];
  return {
    client: { display_name: client.display_name, legal_name: client.legal_name, entity_type: client.entity_type, billing_address: client.billing_address, gstin: client.gstin, pan: client.pan },
    signatory: signatory[0] ?? null,
    org: { legal_name: org.legal_name, brand_name: org.brand_name, address: org.address, tax_id_label: org.tax_id_label, tax_id: org.tax_id, email: org.email, phone: org.phone },
    quotation: { ...s, number: q.number, currency: q.currency },
  };
}

export async function createAgreement(ctx: Ctx, d: z.infer<typeof agreementCreateSchema>) {
  require(ctx, "agreements.write");
  const client = unwrap(await ctx.supabase.from("clients").select("*").eq("id", d.client_id).single()) as ClientRow;
  const tpl = unwrap(await ctx.supabase.from("document_templates").select("id,kind,body,status").eq("id", d.template_id).single()) as { id: string; kind: string; body: string; status: string };
  if (tpl.status !== "active") throw new AppError("rule_violation", "Only an active template can be used.");
  const r = renderTemplate(tpl.body, mergeValues(await mergeDataFor(ctx, client)));
  const row = unwrap(await ctx.supabase.from("agreements").insert({
    client_id: client.id, quotation_id: client.source_quotation_id, template_id: tpl.id, kind: tpl.kind, title: d.title, body: r.body, created_by: ctx.user.id,
  }).select("id").single()) as { id: string };
  return { id: row.id, missing: r.missing, unknown: r.unknown };
}

export async function getAgreement(ctx: Ctx, id: string) {
  require(ctx, "agreements.read");
  const a = unwrap(await ctx.supabase.from("agreements").select("*, client:clients(id,display_name,legal_name)").eq("id", id).maybeSingle()) as
    (AgreementRow & { client_id: string; quotation_id: string; body: string; content_sha256: string | null; void_reason: string | null; client: { id: string; display_name: string; legal_name: string | null } }) | null;
  if (!a) throw new AppError("not_found", "Agreement not found.");
  const sigs = unwrap(await ctx.supabase.from("signature_requests").select("id,provider,status,signer_name,signer_email,signer_designation,evidence,requested_at,completed_at,signed_content_sha256").eq("agreement_id", id).order("requested_at", { ascending: false })) as
    { id: string; provider: string; status: string; signer_name: string; signer_email: string | null; signer_designation: string | null; evidence: string | null; requested_at: string; completed_at: string | null; signed_content_sha256: string }[];
  return { a, sigs, unresolved: unresolved(a.body) };
}

export async function saveAgreementBody(ctx: Ctx, d: z.infer<typeof agreementBodySchema>) {
  require(ctx, "agreements.write");
  unwrap(await ctx.supabase.from("agreements").update({ body: d.body }).eq("id", d.id).eq("status", "draft").select("id").single());
}

export async function approveAgreement(ctx: Ctx, id: string) {
  require(ctx, "agreements.approve");
  const a = unwrap(await ctx.supabase.from("agreements").select("body").eq("id", id).single()) as { body: string };
  const left = unresolved(a.body);
  if (left.length) throw new AppError("rule_violation", `Fill these before approval: ${left.join(", ")}.`);
  return { number: unwrap(await ctx.supabase.rpc("approve_agreement", { p_id: id, p_sha256: sha256(a.body) })) as string };
}

export async function voidAgreement(ctx: Ctx, id: string, reason: string) {
  require(ctx, "agreements.approve");
  unwrap(await ctx.supabase.from("agreements").update({ status: "void", void_reason: reason }).eq("id", id).select("id").single());
}

export async function requestSignature(ctx: Ctx, d: z.infer<typeof signatureRequestSchema>) {
  require(ctx, "agreements.write");
  return { id: unwrap(await ctx.supabase.rpc("request_signature", { p_agreement_id: d.agreement_id, p_signer_name: d.signer_name, p_signer_email: d.signer_email, p_designation: d.signer_designation })) as string };
}

export async function recordSignature(ctx: Ctx, d: z.infer<typeof signatureRecordSchema>) {
  require(ctx, "agreements.approve");
  unwrap(await ctx.supabase.rpc("record_signature", { p_request_id: d.request_id, p_outcome: d.outcome, p_evidence: d.evidence, p_document_id: null }));
}

// Portal ------------------------------------------------------------------------------
export async function portalChecklist(ctx: Ctx) {
  const cl = unwrap(await ctx.supabase.from("onboarding_checklists").select("id,status").eq("status", "open").limit(1)) as { id: string; status: string }[];
  if (!cl[0]) return null;
  const items = unwrap(await ctx.supabase.from("onboarding_items").select("id,label,help,kind,required,status,value_text,review_note,position").eq("checklist_id", cl[0].id).order("position")) as Omit<ItemRow, "template_key" | "client_visible" | "submitted_at" | "reviewed_at">[];
  return { id: cl[0].id, items };
}
