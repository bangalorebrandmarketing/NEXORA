import "server-only";
import type { z } from "zod";
import { AppError } from "@/lib/result";
import { can, require, requireStaff, unwrap, type Ctx } from "@/server/context";
import type {
  addonSchema, driverSchema, estimateCreateSchema, estimateMetaSchema, rateServiceSchema, saveLinesSchema, settingsSchema,
} from "./schemas";

export interface RateDriver { id: string; estimator_service_id: string; label: string; unit: string; hours_per_unit: string; price_per_unit: string; billing: "one_time" | "monthly"; default_qty: string; max_qty: string | null; help: string | null; position: number; active: boolean }
export interface RateAddon { id: string; estimator_service_id: string | null; name: string; unit: string; hours_per_unit: string; price_per_unit: string; billing: "one_time" | "monthly"; description: string | null; position: number; active: boolean }
export interface RateService {
  id: string; code: string; name: string; category: string; description: string | null; base_label: string | null; base_hours: string; base_price: string;
  base_billing: "one_time" | "monthly"; position: number; active: boolean; drivers: RateDriver[]; addons: RateAddon[];
}
export interface EstimatorSettings { hourly_rate: string; tax_rule_id: string | null; validity_days: number; rates_confirmed: boolean; confirmed_at: string | null; tax: { name: string; rate: string } | null }
export interface EstimateLine {
  id: string; block_id: string; block_title: string; position: number; kind: "base" | "driver" | "addon" | "custom"; estimator_service_id: string | null; source_id: string | null;
  label: string; unit: string | null; quantity: string; hours_per_unit: string; price_per_unit: string; billing: "one_time" | "monthly"; complimentary: boolean; line_hours: string; line_amount: string;
}
export interface Estimate {
  id: string; number: string; title: string; prepared_for: string; lead_id: string | null; status: string; notes: string | null; valid_until: string | null;
  tax_label: string | null; tax_percent: string | null; adjustment: string; one_time_hours: string; one_time_subtotal: string; one_time_tax: string; one_time_total: string;
  monthly_hours: string; monthly_subtotal: string; monthly_tax: string; monthly_total: string; quotation_id: string | null; created_at: string; updated_at: string;
  lead?: { id: string; contact_name: string | null; company_name: string | null; email: string | null; phone_e164: string | null } | null;
}

const ensureUse = (ctx: Ctx) => {
  requireStaff(ctx);
  if (!can(ctx, "sales.read") && !can(ctx, "services.read")) throw new AppError("forbidden", "You do not have permission to do this.");
};

// Rate card ----------------------------------------------------------------------
export async function getSettings(ctx: Ctx): Promise<EstimatorSettings> {
  ensureUse(ctx);
  return unwrap(await ctx.supabase.from("estimator_settings")
    .select("hourly_rate,tax_rule_id,validity_days,rates_confirmed,confirmed_at,tax:tax_rules(name,rate)").single()) as unknown as EstimatorSettings;
}

export async function rateCard(ctx: Ctx, opts: { includeInactive?: boolean } = {}) {
  ensureUse(ctx);
  let sq = ctx.supabase.from("estimator_services").select("*").order("position").order("name");
  let dq = ctx.supabase.from("estimator_drivers").select("*").order("position");
  let aq = ctx.supabase.from("estimator_addons").select("*").order("position");
  if (!opts.includeInactive) { sq = sq.eq("active", true); dq = dq.eq("active", true); aq = aq.eq("active", true); }
  const [services, drivers, addons] = await Promise.all([sq, dq, aq]);
  const ds = unwrap(drivers) as RateDriver[];
  const as = unwrap(addons) as RateAddon[];
  const list = (unwrap(services) as Omit<RateService, "drivers" | "addons">[]).map((s) => ({
    ...s, drivers: ds.filter((d) => d.estimator_service_id === s.id), addons: as.filter((a) => a.estimator_service_id === s.id),
  }));
  return { services: list as RateService[], generalAddons: as.filter((a) => a.estimator_service_id === null) };
}

export async function saveSettings(ctx: Ctx, d: z.infer<typeof settingsSchema>) {
  require(ctx, "services.write");
  const before = await getSettings(ctx);
  const confirming = d.rates_confirmed && !before.rates_confirmed;
  unwrap(await ctx.supabase.from("estimator_settings").update({
    hourly_rate: d.hourly_rate, tax_rule_id: d.tax_rule_id, validity_days: d.validity_days, rates_confirmed: d.rates_confirmed,
    ...(confirming ? { confirmed_by: ctx.user.id, confirmed_at: new Date().toISOString() } : {}),
    ...(!d.rates_confirmed ? { confirmed_by: null, confirmed_at: null } : {}),
    updated_by: ctx.user.id, updated_at: new Date().toISOString(),
  }).eq("id", true).select("hourly_rate").single());
}
export async function saveRateService(ctx: Ctx, d: z.infer<typeof rateServiceSchema>) {
  require(ctx, "services.write");
  const { id, ...row } = d;
  const payload = { ...row, updated_at: new Date().toISOString() };
  if (id) return unwrap(await ctx.supabase.from("estimator_services").update(payload).eq("id", id).select("id").single()) as { id: string };
  return unwrap(await ctx.supabase.from("estimator_services").insert(payload).select("id").single()) as { id: string };
}
export async function saveDriver(ctx: Ctx, d: z.infer<typeof driverSchema>) {
  require(ctx, "services.write");
  const { id, ...row } = d;
  if (id) return unwrap(await ctx.supabase.from("estimator_drivers").update(row).eq("id", id).select("id").single()) as { id: string };
  return unwrap(await ctx.supabase.from("estimator_drivers").insert(row).select("id").single()) as { id: string };
}
export async function saveAddon(ctx: Ctx, d: z.infer<typeof addonSchema>) {
  require(ctx, "services.write");
  const { id, ...row } = d;
  if (id) return unwrap(await ctx.supabase.from("estimator_addons").update(row).eq("id", id).select("id").single()) as { id: string };
  return unwrap(await ctx.supabase.from("estimator_addons").insert(row).select("id").single()) as { id: string };
}

// Estimates ----------------------------------------------------------------------
const EST_COLS = "id,number,title,prepared_for,lead_id,status,notes,valid_until,tax_label,tax_percent,adjustment,one_time_hours,one_time_subtotal,one_time_tax,one_time_total,monthly_hours,monthly_subtotal,monthly_tax,monthly_total,quotation_id,created_at,updated_at";

export async function listEstimates(ctx: Ctx) {
  requireStaff(ctx);
  require(ctx, "sales.read");
  return unwrap(await ctx.supabase.from("estimates").select(EST_COLS).order("created_at", { ascending: false }).limit(200)) as Estimate[];
}

export async function getEstimate(ctx: Ctx, id: string) {
  requireStaff(ctx);
  require(ctx, "sales.read");
  const e = unwrap(await ctx.supabase.from("estimates").select(`${EST_COLS},lead:leads(id,contact_name,company_name,email,phone_e164)`).eq("id", id).maybeSingle()) as Estimate | null;
  if (!e) throw new AppError("not_found", "Estimate not found.");
  const lines = unwrap(await ctx.supabase.from("estimate_lines").select("*").eq("estimate_id", id).order("position")) as EstimateLine[];
  return { e, lines };
}

export async function createEstimate(ctx: Ctx, d: z.infer<typeof estimateCreateSchema>) {
  requireStaff(ctx);
  require(ctx, "sales.write");
  return unwrap(await ctx.supabase.from("estimates").insert({ title: d.title, prepared_for: d.prepared_for, lead_id: d.lead_id }).select("id").single()) as { id: string };
}

export async function updateEstimateMeta(ctx: Ctx, d: z.infer<typeof estimateMetaSchema>) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("estimates").update({
    title: d.title, prepared_for: d.prepared_for, notes: d.notes, valid_until: d.valid_until, tax_percent: d.tax_percent,
    tax_label: d.tax_percent === null ? null : undefined,
  }).eq("id", d.id).select("id").single());
}

export async function saveLines(ctx: Ctx, d: z.infer<typeof saveLinesSchema>) {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.rpc("save_estimate_lines", { p_estimate: d.id, p_lines: d.lines, p_adjustment: d.adjustment }));
  const { e } = await getEstimate(ctx, d.id);
  return e;
}

export async function setEstimateStatus(ctx: Ctx, id: string, status: "draft" | "shared" | "archived") {
  require(ctx, "sales.write");
  unwrap(await ctx.supabase.from("estimates").update({ status }).eq("id", id).select("id").single());
}

export async function duplicateEstimate(ctx: Ctx, id: string) {
  require(ctx, "sales.write");
  const { e, lines } = await getEstimate(ctx, id);
  const copy = await createEstimate(ctx, { title: e.title, prepared_for: e.prepared_for, lead_id: e.lead_id });
  // Fresh block ids so the copy is independent.
  const blockMap = new Map<string, string>();
  const newLines = lines.map((l) => {
    if (!blockMap.has(l.block_id)) blockMap.set(l.block_id, crypto.randomUUID());
    return {
      block_id: blockMap.get(l.block_id)!, block_title: l.block_title, kind: l.kind, estimator_service_id: l.estimator_service_id, source_id: l.source_id,
      label: l.label, unit: l.unit, quantity: Number(l.quantity), hours_per_unit: Number(l.hours_per_unit), price_per_unit: Number(l.price_per_unit),
      billing: l.billing, complimentary: l.complimentary,
    };
  });
  unwrap(await ctx.supabase.rpc("save_estimate_lines", { p_estimate: copy.id, p_lines: newLines, p_adjustment: Number(e.adjustment) }));
  return copy;
}

/** Draft quotations the user could copy this estimate into (quotations for opportunities they can write). */
export async function draftQuotationsFor(ctx: Ctx, leadId: string | null) {
  if (!can(ctx, "sales.write")) return [];
  let q = ctx.supabase.from("quotations").select("id,version,opportunity:opportunities!inner(id,title,lead_id)").eq("status", "draft").order("created_at", { ascending: false }).limit(50);
  if (leadId) q = q.eq("opportunity.lead_id", leadId);
  return unwrap(await q) as unknown as { id: string; version: number; opportunity: { id: string; title: string; lead_id: string | null } }[];
}

export async function copyToQuotation(ctx: Ctx, id: string, quotationId: string) {
  require(ctx, "sales.write");
  const n = unwrap(await ctx.supabase.rpc("copy_estimate_to_quotation", { p_estimate: id, p_quote: quotationId })) as number;
  return { lines: n, quotation_id: quotationId };
}
