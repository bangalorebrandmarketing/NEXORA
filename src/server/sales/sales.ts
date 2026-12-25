import "server-only";
import { AppError } from "@/lib/result";
import { require, requireStaff, unwrap, type Ctx } from "@/server/context";
import { fromLocalInput } from "@/lib/format";
import {
  brdContentSchema, discoverySchema, factSchema, itemCostSchema, opportunityCreateSchema, opportunityUpdateSchema,
  parseTaskTemplate, quoteItemSchema, quoteUpdateSchema, researchSchema, serviceSchema, type BrdContent,
} from "./schemas";
import type { z } from "zod";
import type { OrgProfile } from "@/server/pdf/letterhead";
import type { orgProfileSchema } from "./schemas";

// Opportunities -------------------------------------------------------------
export async function createOpportunity(ctx: Ctx, input: z.infer<typeof opportunityCreateSchema>) {
  requireStaff(ctx);
  require(ctx, "sales.write");
  const row = unwrap(
    await ctx.supabase.from("opportunities").insert({
      lead_id: input.lead_id, title: input.title, estimated_value: input.estimated_value ?? null,
      expected_close_date: input.expected_close_date ?? null, owner_id: ctx.user.id, created_by: ctx.user.id,
    }).select("id").single(),
  ) as { id: string };
  return row;
}

export async function updateOpportunity(ctx: Ctx, input: z.infer<typeof opportunityUpdateSchema>) {
  require(ctx, "sales.write");
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() };
  if (input.stage) patch.stage = input.stage;
  if (input.stage === "lost") patch.lost_reason = input.lost_reason;
  if (input.estimated_value !== undefined) patch.estimated_value = input.estimated_value;
  unwrap(await ctx.supabase.from("opportunities").update(patch).eq("id", input.id).select("id").single());
}

export async function listOpportunities(ctx: Ctx) {
  requireStaff(ctx);
  require(ctx, "sales.read");
  return unwrap(
    await ctx.supabase.from("opportunities")
      .select("id,title,stage,estimated_value,currency,expected_close_date,updated_at,lead:leads(id,contact_name,company_name),owner:profiles!opportunities_owner_id_fkey(full_name)")
      .order("updated_at", { ascending: false }).limit(300),
  ) as unknown as {
    id: string; title: string; stage: string; estimated_value: string | null; currency: string; expected_close_date: string | null; updated_at: string;
    lead: { id: string; contact_name: string | null; company_name: string | null } | null; owner: { full_name: string | null } | null;
  }[];
}

export async function getOpportunity(ctx: Ctx, id: string) {
  requireStaff(ctx);
  require(ctx, "sales.read");
  const opp = unwrap(
    await ctx.supabase.from("opportunities")
      .select("id,title,stage,estimated_value,currency,expected_close_date,lost_reason,owner_id,created_at,lead:leads(id,contact_name,company_name,phone_e164,email,requirement)")
      .eq("id", id).maybeSingle(),
  ) as unknown as {
    id: string; title: string; stage: string; estimated_value: string | null; currency: string; expected_close_date: string | null;
    lost_reason: string | null; owner_id: string | null; created_at: string;
    lead: { id: string; contact_name: string | null; company_name: string | null; phone_e164: string | null; email: string | null; requirement: string | null } | null;
  } | null;
  if (!opp) throw new AppError("not_found", "Opportunity not found.");
  const [discovery, research, brds, quotes] = await Promise.all([
    ctx.supabase.from("discovery_records").select("*").eq("opportunity_id", id).order("meeting_at", { ascending: false, nullsFirst: true }),
    ctx.supabase.from("research_records").select("*, facts:research_facts(*)").eq("opportunity_id", id).order("created_at"),
    ctx.supabase.from("brd_versions").select("id,version,status,content,change_summary,created_at,submitted_at,decided_at,rejection_reason,decided_by").eq("opportunity_id", id).order("version", { ascending: false }),
    ctx.supabase.from("quotations").select("id,number,version,status,total,currency,valid_until,approved_at,accepted_at,brd_version_id").eq("opportunity_id", id).order("version", { ascending: false }),
  ]);
  return {
    opp,
    discovery: unwrap(discovery) as DiscoveryRow[],
    research: unwrap(research) as ResearchRow[],
    brds: unwrap(brds) as BrdRow[],
    quotes: unwrap(quotes) as QuoteSummary[],
  };
}
export interface DiscoveryRow { id: string; title: string; meeting_at: string | null; timezone: string; attendees: { line: string }[]; meet_url: string | null; notes: string | null; questions: string | null; actions: string | null; next_steps: string | null; recording_consent: boolean }
export interface ResearchRow { id: string; industry: string | null; business_model: string | null; audience: string | null; geography: string | null; competitors: string | null; web_presence: string | null; challenges: string | null; reviewed_at: string | null; facts: { id: string; statement: string; kind: "verified" | "hypothesis"; source_url: string | null; source_note: string | null; ai_generated: boolean }[] }
export interface BrdRow { id: string; version: number; status: string; content: BrdContent; change_summary: string | null; created_at: string; submitted_at: string | null; decided_at: string | null; rejection_reason: string | null; decided_by: string | null }
export interface QuoteSummary { id: string; number: string | null; version: number; status: string; total: string; currency: string; valid_until: string | null; approved_at: string | null; accepted_at: string | null; brd_version_id: string }

// Discovery and research -----------------------------------------------------
export async function saveDiscovery(ctx: Ctx, d: z.infer<typeof discoverySchema>) {
  require(ctx, "sales.write");
  const row = {
    opportunity_id: d.opportunity_id, title: d.title,
    meeting_at: d.meeting_at ? fromLocalInput(d.meeting_at) : null,
    attendees: (d.attendees ?? "").split("\n").map((l) => l.trim()).filter(Boolean).map((line) => ({ line })),
    organiser_id: ctx.user.id, meet_url: d.meet_url ?? null, notes: d.notes ?? null, questions: d.questions ?? null,
    actions: d.actions ?? null, next_steps: d.next_steps ?? null, recording_consent: d.recording_consent,
    updated_at: new Date().toISOString(),
  };
  if (d.id) return unwrap(await ctx.supabase.from("discovery_records").update(row).eq("id", d.id).select("id").single());
  return unwrap(await ctx.supabase.from("discovery_records").insert(row).select("id").single());
}

export async function saveResearch(ctx: Ctx, d: z.infer<typeof researchSchema>) {
  require(ctx, "sales.write");
  const { id, ...rest } = d;
  const row = { ...Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v ?? null])), updated_at: new Date().toISOString() };
  if (id) return unwrap(await ctx.supabase.from("research_records").update(row).eq("id", id).select("id").single());
  return unwrap(await ctx.supabase.from("research_records").insert(row).select("id").single());
}

export async function addFact(ctx: Ctx, d: z.infer<typeof factSchema>) {
  require(ctx, "sales.write");
  return unwrap(await ctx.supabase.from("research_facts").insert({
    research_id: d.research_id, statement: d.statement, kind: d.kind, source_url: d.source_url ?? null, source_note: d.source_note ?? null,
  }).select("id").single());
}

export async function markResearchReviewed(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("research_records").update({ reviewer_id: ctx.user.id, reviewed_at: new Date().toISOString() }).eq("id", id).select("id").single());
}

// BRD -------------------------------------------------------------------------
export async function newBrdVersion(ctx: Ctx, opportunityId: string, changeSummary?: string) {
  require(ctx, "sales.write");
  const id = unwrap(await ctx.supabase.rpc("new_brd_version", { p_opportunity_id: opportunityId, p_change_summary: changeSummary ?? null })) as string;
  return { id };
}

export async function saveBrdContent(ctx: Ctx, id: string, content: unknown) {
  require(ctx, "sales.write");
  const parsed = brdContentSchema.parse(content);
  unwrap(await ctx.supabase.from("brd_versions").update({ content: parsed }).eq("id", id).select("id").single());
}

export async function submitBrd(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  const brd = unwrap(await ctx.supabase.from("brd_versions").select("content,status").eq("id", id).single()) as { content: BrdContent; status: string };
  if (brd.status !== "draft") throw new AppError("rule_violation", "Only a draft can be submitted.");
  const c = brdContentSchema.parse(brd.content);
  const missing = (["objectives", "scope"] as const).filter((k) => !c[k]);
  if (missing.length || c.deliverables.length === 0) {
    throw new AppError("rule_violation", "Add objectives, scope and at least one deliverable before submitting.");
  }
  unwrap(await ctx.supabase.from("brd_versions").update({ status: "submitted", submitted_at: new Date().toISOString() }).eq("id", id).select("id").single());
}

export async function withdrawBrd(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("brd_versions").update({ status: "draft", submitted_at: null }).eq("id", id).eq("status", "submitted").select("id").single());
}

export async function decideBrd(ctx: Ctx, id: string, approve: boolean, reason?: string) {
  require(ctx, "brd.approve");
  unwrap(await ctx.supabase.rpc("decide_brd", { p_brd_id: id, p_approve: approve, p_reason: reason ?? null }));
}

// Services ----------------------------------------------------------------------
const lines = (t?: string) => (t ?? "").split("\n").map((s) => s.trim()).filter(Boolean);
const csv = (t?: string) => (t ?? "").split(",").map((s) => s.trim()).filter(Boolean);

export async function saveService(ctx: Ctx, d: z.infer<typeof serviceSchema>) {
  require(ctx, "services.write");
  const { tasks, errors } = parseTaskTemplate(d.task_template);
  if (errors.length) throw new AppError("validation", "Check the task template.", { task_template: errors });
  const row = {
    code: d.code, name: d.name, category: d.category, description: d.description ?? null, pricing_model: d.pricing_model,
    unit_label: d.unit_label ?? null, list_price: d.list_price, deliverables: lines(d.deliverables), task_template: tasks,
    skills: csv(d.skills), tools: csv(d.tools), standard_duration_days: d.standard_duration_days, status: d.status,
    updated_at: new Date().toISOString(),
  };
  if (d.id) return unwrap(await ctx.supabase.from("services").update(row).eq("id", d.id).is("client_id", null).select("id").single());
  return unwrap(await ctx.supabase.from("services").insert(row).select("id").single());
}

export async function listServices(ctx: Ctx, opts: { activeOnly?: boolean } = {}) {
  require(ctx, "services.read");
  let q = ctx.supabase.from("services").select("*").is("client_id", null).order("category").order("name");
  if (opts.activeOnly) q = q.eq("status", "active");
  return unwrap(await q) as ServiceRow[];
}
export interface ServiceRow {
  id: string; code: string; name: string; category: string; description: string | null; pricing_model: string; unit_label: string | null;
  list_price: string | null; currency: string; deliverables: string[]; task_template: { task: string; role: string; hours: number }[];
  skills: string[]; tools: string[]; standard_duration_days: number | null; status: string;
}

export async function setRoleRate(ctx: Ctx, role: string, hourlyCost: number) {
  require(ctx, "pricing.internal", "services.write");
  unwrap(await ctx.supabase.from("role_cost_rates").upsert({ role_label: role.trim().toLowerCase(), hourly_cost: hourlyCost, updated_by: ctx.user.id, updated_at: new Date().toISOString() }).select("role_label"));
}
export async function setServiceCosting(ctx: Ctx, serviceId: string, floor: number | null, direct: number) {
  require(ctx, "pricing.internal", "services.write");
  unwrap(await ctx.supabase.from("service_costing").upsert({ service_id: serviceId, floor_unit_price: floor, direct_cost_per_unit: direct, updated_by: ctx.user.id, updated_at: new Date().toISOString() }).select("service_id"));
}

// Quotations ----------------------------------------------------------------------
export async function createQuotation(ctx: Ctx, opportunityId: string) {
  require(ctx, "sales.write");
  const brd = unwrap(await ctx.supabase.from("brd_versions").select("id").eq("opportunity_id", opportunityId).eq("status", "approved").maybeSingle()) as { id: string } | null;
  if (!brd) throw new AppError("rule_violation", "Approve a BRD before drafting a quotation.");
  const existing = unwrap(await ctx.supabase.from("quotations").select("version").eq("opportunity_id", opportunityId).order("version", { ascending: false }).limit(1)) as { version: number }[];
  return unwrap(await ctx.supabase.from("quotations").insert({
    opportunity_id: opportunityId, brd_version_id: brd.id, version: (existing[0]?.version ?? 0) + 1, created_by: ctx.user.id,
  }).select("id").single()) as { id: string };
}

export async function getQuotation(ctx: Ctx, id: string) {
  require(ctx, "sales.read");
  const q = unwrap(await ctx.supabase.from("quotations")
    .select("*, opportunity:opportunities(id,title,lead:leads(contact_name,company_name,email,phone_e164))").eq("id", id).maybeSingle()) as QuoteFull | null;
  if (!q) throw new AppError("not_found", "Quotation not found.");
  const items = unwrap(await ctx.supabase.from("quotation_items").select("*").eq("quotation_id", id).order("position").order("created_at")) as QuoteItem[];
  let costs: ItemCost[] = [];
  if (ctx.user.permissions.has("pricing.internal") && items.length) {
    costs = unwrap(await ctx.supabase.from("quotation_item_costs").select("*").in("item_id", items.map((i) => i.id))) as ItemCost[];
  }
  return { q, items, costs };
}
export interface QuoteFull {
  id: string; opportunity_id: string; brd_version_id: string; number: string | null; version: number; status: string; currency: string;
  valid_until: string | null; intro: string | null; terms: string | null; tax_label: string | null; tax_percent: string | null;
  subtotal: string; discount_total: string; tax_amount: string; total: string; rejection_reason: string | null; override_reason: string | null;
  approved_at: string | null; sent_at: string | null; accepted_at: string | null; acceptance_evidence: string | null; snapshot: Record<string, unknown> | null;
  pdf_document_id: string | null; created_at: string;
  opportunity: { id: string; title: string; lead: { contact_name: string | null; company_name: string | null; email: string | null; phone_e164: string | null } | null } | null;
}
export interface QuoteItem { id: string; service_id: string | null; name: string; description: string | null; pricing_model: string; quantity: string; unit_label: string | null; unit_price: string; discount: string; complimentary: boolean; line_total: string; position: number }
export interface ItemCost { item_id: string; est_hours: string; hourly_cost: string; direct_expenses: string; vendor_costs: string; floor_unit_price: string | null; internal_cost: string }

export async function updateQuotation(ctx: Ctx, d: z.infer<typeof quoteUpdateSchema>) {
  require(ctx, "sales.write");
  const { id, ...rest } = d;
  unwrap(await ctx.supabase.from("quotations").update({
    valid_until: rest.valid_until ?? null, intro: rest.intro ?? null, terms: rest.terms ?? null,
    tax_label: rest.tax_label ?? null, tax_percent: rest.tax_percent,
  }).eq("id", id).select("id").single());
}

export async function addQuoteItem(ctx: Ctx, d: z.infer<typeof quoteItemSchema>) {
  require(ctx, "sales.write");
  const pos = unwrap(await ctx.supabase.from("quotation_items").select("position").eq("quotation_id", d.quotation_id).order("position", { ascending: false }).limit(1)) as { position: number }[];
  return unwrap(await ctx.supabase.from("quotation_items").insert({
    quotation_id: d.quotation_id, service_id: d.service_id ?? null, name: d.name, description: d.description ?? null,
    pricing_model: d.pricing_model, quantity: d.quantity, unit_label: d.unit_label ?? null, unit_price: d.unit_price,
    discount: d.discount, complimentary: d.complimentary, position: (pos[0]?.position ?? 0) + 1,
  }).select("id").single());
}

export async function removeQuoteItem(ctx: Ctx, itemId: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("quotation_items").delete().eq("id", itemId).select("id"));
}

export async function updateItemCost(ctx: Ctx, d: z.infer<typeof itemCostSchema>) {
  require(ctx, "pricing.internal");
  const { item_id, ...rest } = d;
  unwrap(await ctx.supabase.from("quotation_item_costs").update({ ...rest, updated_at: new Date().toISOString() }).eq("item_id", item_id).select("item_id").single());
}

export async function submitQuotation(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.rpc("submit_quotation", { p_id: id }));
}
export async function withdrawQuotation(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("quotations").update({ status: "draft" }).eq("id", id).eq("status", "submitted").select("id").single());
}
export async function decideQuotation(ctx: Ctx, id: string, approve: boolean, reason?: string) {
  require(ctx, "quotes.approve");
  return unwrap(await ctx.supabase.rpc("decide_quotation", { p_id: id, p_approve: approve, p_reason: reason ?? null })) as {
    net: number; internal_cost: number; contribution: number; below_floor_lines: number;
  };
}
export async function markQuotationSent(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("quotations").update({ status: "sent" }).eq("id", id).eq("status", "approved").select("id").single());
}
export async function declineQuotation(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("quotations").update({ status: "declined" }).eq("id", id).in("status", ["approved", "sent"]).select("id").single());
}
export async function acceptQuotation(ctx: Ctx, id: string, evidence: string) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.rpc("accept_quotation", { p_id: id, p_evidence: evidence }));
}
export async function newQuotationVersion(ctx: Ctx, fromId: string) {
  require(ctx, "sales.write");
  return { id: unwrap(await ctx.supabase.rpc("new_quotation_version", { p_from: fromId })) as string };
}

// Organisation profile (letterhead) ------------------------------------------------
export async function getOrgProfile(ctx: Ctx) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("org_profile").select("brand_name,legal_name,tagline,phone,email,website,address,tax_id_label,tax_id,invoice_prefix,payment_instructions,default_payment_terms,updated_at").single()) as OrgProfile & { updated_at: string; invoice_prefix: string; payment_instructions: string | null; default_payment_terms: string | null };
}
export async function saveOrgProfile(ctx: Ctx, d: z.infer<typeof orgProfileSchema>) {
  require(ctx, "settings.manage");
  const row = Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v ?? null]));
  unwrap(await ctx.supabase.from("org_profile").update({ ...row, updated_by: ctx.user.id, updated_at: new Date().toISOString() }).eq("id", true).select("brand_name").single());
}

export async function getBrd(ctx: Ctx, id: string) {
  requireStaff(ctx);
  require(ctx, "sales.read");
  const b = unwrap(await ctx.supabase.from("brd_versions")
    .select("id,opportunity_id,version,status,content,change_summary,created_at,submitted_at,decided_at,rejection_reason,decided_by,opportunity:opportunities(id,title,lead:leads(contact_name,company_name))")
    .eq("id", id).maybeSingle()) as (BrdRow & { opportunity_id: string; opportunity: { id: string; title: string; lead: { contact_name: string | null; company_name: string | null } | null } | null }) | null;
  if (!b) throw new AppError("not_found", "BRD not found.");
  return b;
}

/** Data for a quotation PDF. Accepted quotations print from their frozen snapshot. */
export async function quotationPdfData(ctx: Ctx, id: string) {
  const { q, items } = await getQuotation(ctx, id);
  const lead = q.opportunity?.lead;
  // Accepted: print exactly what was frozen at acceptance, never the live rows.
  const snap = q.status === "accepted" && q.snapshot ? (q.snapshot as unknown as Partial<QuoteFull> & { items?: QuoteItem[] }) : null;
  const src = { ...q, ...(snap ?? {}) };
  return {
    number: src.number, version: src.version, status: q.status, currency: src.currency, valid_until: src.valid_until, created_at: q.created_at,
    approved_at: q.approved_at, intro: q.intro, terms: src.terms, tax_label: src.tax_label, tax_percent: src.tax_percent,
    subtotal: src.subtotal, discount_total: src.discount_total, tax_amount: src.tax_amount, total: src.total,
    client: { contact_name: lead?.contact_name ?? null, company_name: lead?.company_name ?? null, email: lead?.email ?? null, phone_e164: lead?.phone_e164 ?? null },
    title: q.opportunity?.title ?? "Quotation",
    items: (snap?.items ?? items).map((i) => ({ name: i.name, description: i.description, pricing_model: i.pricing_model, quantity: i.quantity, unit_label: i.unit_label, unit_price: i.unit_price, discount: i.discount, complimentary: i.complimentary, line_total: i.line_total })),
  };
}
