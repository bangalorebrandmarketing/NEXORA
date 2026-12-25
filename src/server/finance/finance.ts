import "server-only";
import type { z } from "zod";
import { AppError } from "@/lib/result";
import { can, require, requireStaff, unwrap, type Ctx } from "@/server/context";
import type { InvoicePdfData } from "@/server/pdf/documents";
import type {
  allocateSchema, creditNoteSchema, expenseSchema, invoiceHeaderSchema, invoiceLineSchema, issueSchema, payContractorSchema,
  paymentSchema, taxRuleSchema, toolAllocationSchema, toolSchema, voidSchema,
} from "./schemas";

export interface InvoiceListRow {
  id: string; number: string | null; status: string; issue_date: string | null; due_date: string | null; total: string; balance: string;
  client_id: string; engagement_id: string | null; period_id: string | null; created_at: string; clients: { display_name: string } | null;
}

export async function listInvoices(ctx: Ctx, f: { status?: string; clientId?: string; engagementId?: string } = {}) {
  require(ctx, "finance.read");
  let q = ctx.supabase.from("invoices").select("id,number,status,issue_date,due_date,total,balance,client_id,engagement_id,period_id,created_at,clients(display_name)")
    .order("created_at", { ascending: false }).limit(500);
  if (f.status === "overdue") q = q.in("status", ["issued", "partially_paid"]).lt("due_date", new Date().toISOString().slice(0, 10));
  else if (f.status === "open") q = q.in("status", ["issued", "partially_paid"]);
  else if (f.status) q = q.eq("status", f.status);
  if (f.clientId) q = q.eq("client_id", f.clientId);
  if (f.engagementId) q = q.eq("engagement_id", f.engagementId);
  return unwrap(await q) as unknown as InvoiceListRow[];
}

export async function getInvoice(ctx: Ctx, id: string) {
  // Staff need finance.read; a client portal user reads only their own issued invoices (RLS).
  if (ctx.user.userType !== "client") { requireStaff(ctx); require(ctx, "finance.read"); }
  const inv = unwrap(await ctx.supabase.from("invoices").select("*, clients(id,display_name,legal_name,billing_address,gstin,po_required), engagements(id,title,type)").eq("id", id).maybeSingle()) as
    (Omit<InvoicePdfData, "client_name" | "items" | "taxes"> & {
      id: string; client_id: string; engagement_id: string | null; period_id: string | null; void_reason: string | null; issued_at: string | null; created_at: string;
      clients: { id: string; display_name: string; legal_name: string | null; billing_address: string | null; gstin: string | null; po_required: boolean };
      engagements: { id: string; title: string; type: string } | null;
    }) | null;
  if (!inv) throw new AppError("not_found", "Invoice not found.");
  const [items, taxes, allocations, credits, rules] = await Promise.all([
    ctx.supabase.from("invoice_items").select("id,position,description,sac_code,quantity,unit_price,amount").eq("invoice_id", id).order("position"),
    ctx.supabase.from("invoice_taxes").select("tax_rule_id,name,rate,amount").eq("invoice_id", id).order("name"),
    ctx.supabase.from("payment_allocations").select("amount, payments(id,receipt_number,received_on,method,reference)").eq("invoice_id", id),
    ctx.supabase.from("credit_notes").select("id,number,amount,reason,created_at").eq("invoice_id", id).order("created_at"),
    ctx.supabase.from("tax_rules").select("id,name,rate").eq("active", true).order("name"),
  ]);
  return {
    invoice: inv,
    items: unwrap(items) as { id: string; position: number; description: string; sac_code: string | null; quantity: string; unit_price: string; amount: string }[],
    taxes: unwrap(taxes) as { tax_rule_id: string; name: string; rate: string; amount: string }[],
    allocations: unwrap(allocations) as unknown as { amount: string; payments: { id: string; receipt_number: string; received_on: string; method: string; reference: string } }[],
    credits: unwrap(credits) as { id: string; number: string; amount: string; reason: string; created_at: string }[],
    rules: unwrap(rules) as { id: string; name: string; rate: string }[],
  };
}

export async function invoicePdfData(ctx: Ctx, id: string): Promise<InvoicePdfData> {
  const d = await getInvoice(ctx, id);
  return { ...d.invoice, client_name: d.invoice.clients.legal_name ?? d.invoice.clients.display_name, items: d.items, taxes: d.taxes };
}

/** A client portal user's own issued invoices (RLS limits rows to their client). */
export async function portalInvoices(ctx: Ctx) {
  if (ctx.user.userType !== "client") throw new AppError("forbidden", "Client access only.");
  return unwrap(await ctx.supabase.from("invoices").select("id,number,status,issue_date,due_date,total,balance").order("issue_date", { ascending: false })) as
    { id: string; number: string; status: string; issue_date: string; due_date: string; total: string; balance: string }[];
}

export async function createInvoiceDraft(ctx: Ctx, engagementId: string, periodId: string | null) {
  require(ctx, "finance.write");
  const id = unwrap(await ctx.supabase.rpc("create_invoice_draft", { p_engagement: engagementId, p_period: periodId })) as string;
  return { id };
}
export async function saveInvoiceHeader(ctx: Ctx, d: z.infer<typeof invoiceHeaderSchema>) {
  require(ctx, "finance.write");
  const { id, ...rest } = d;
  unwrap(await ctx.supabase.from("invoices").update(Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, v ?? null]))).eq("id", id).select("id").single());
}
export async function addInvoiceLine(ctx: Ctx, d: z.infer<typeof invoiceLineSchema>) {
  require(ctx, "finance.write");
  const pos = unwrap(await ctx.supabase.from("invoice_items").select("position").eq("invoice_id", d.invoice_id).order("position", { ascending: false }).limit(1)) as { position: number }[];
  unwrap(await ctx.supabase.from("invoice_items").insert({ ...d, sac_code: d.sac_code ?? null, position: (pos[0]?.position ?? 0) + 1 }).select("id").single());
}
export async function removeInvoiceLine(ctx: Ctx, id: string) {
  require(ctx, "finance.write");
  unwrap(await ctx.supabase.from("invoice_items").delete().eq("id", id).select("id"));
}
export async function setInvoiceTax(ctx: Ctx, invoiceId: string, ruleId: string, on: boolean) {
  require(ctx, "finance.write");
  if (on) unwrap(await ctx.supabase.from("invoice_taxes").insert({ invoice_id: invoiceId, tax_rule_id: ruleId, name: "", rate: 0 }).select("tax_rule_id").single());
  else unwrap(await ctx.supabase.from("invoice_taxes").delete().eq("invoice_id", invoiceId).eq("tax_rule_id", ruleId).select("tax_rule_id"));
}
export async function deleteDraftInvoice(ctx: Ctx, id: string) {
  require(ctx, "finance.write");
  unwrap(await ctx.supabase.from("invoices").delete().eq("id", id).eq("status", "draft").select("id"));
}
export async function issueInvoice(ctx: Ctx, d: z.infer<typeof issueSchema>) {
  require(ctx, "finance.write");
  return { number: unwrap(await ctx.supabase.rpc("issue_invoice", { p_id: d.id, p_issue_date: d.issue_date, p_due_date: d.due_date })) as string };
}
export async function voidInvoice(ctx: Ctx, d: z.infer<typeof voidSchema>) {
  require(ctx, "finance.write");
  unwrap(await ctx.supabase.rpc("void_invoice", { p_id: d.id, p_reason: d.reason }));
}
export async function issueCreditNote(ctx: Ctx, d: z.infer<typeof creditNoteSchema>) {
  require(ctx, "finance.write");
  unwrap(await ctx.supabase.rpc("issue_credit_note", { p_invoice: d.invoice_id, p_amount: d.amount, p_reason: d.reason }));
}

// ---------------------------------------------------------------- payments
export async function listPayments(ctx: Ctx, clientId?: string) {
  require(ctx, "finance.read");
  let q = ctx.supabase.from("payments").select("id,receipt_number,received_on,amount,tds_amount,method,reference,evidence,client_id,clients(display_name),payment_allocations(amount,invoice_id)")
    .order("received_on", { ascending: false }).limit(500);
  if (clientId) q = q.eq("client_id", clientId);
  const rows = unwrap(await q) as unknown as {
    id: string; receipt_number: string; received_on: string; amount: string; tds_amount: string; method: string; reference: string; evidence: string; client_id: string;
    clients: { display_name: string } | null; payment_allocations: { amount: string; invoice_id: string }[];
  }[];
  return rows.map((r) => ({ ...r, unallocated: Number(r.amount) + Number(r.tds_amount) - r.payment_allocations.reduce((s, a) => s + Number(a.amount), 0) }));
}
export async function recordPayment(ctx: Ctx, d: z.infer<typeof paymentSchema>) {
  require(ctx, "payments.reconcile");
  const allocations = d.invoice_id && d.allocate > 0 ? [{ invoice_id: d.invoice_id, amount: d.allocate }] : [];
  const id = unwrap(await ctx.supabase.rpc("record_payment", {
    p_client: d.client_id, p_received_on: d.received_on, p_amount: d.amount, p_method: d.method, p_reference: d.reference,
    p_evidence: d.evidence, p_allocations: allocations, p_tds: d.tds_amount,
  })) as string;
  return { id };
}
export async function allocatePayment(ctx: Ctx, d: z.infer<typeof allocateSchema>) {
  require(ctx, "payments.reconcile");
  unwrap(await ctx.supabase.rpc("allocate_payment", { p_payment: d.payment_id, p_invoice: d.invoice_id, p_amount: d.amount }));
}

// ---------------------------------------------------------------- tax rules, expenses, tools
export async function listTaxRules(ctx: Ctx) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("tax_rules").select("id,name,rate,active,notes").order("name")) as { id: string; name: string; rate: string; active: boolean; notes: string | null }[];
}
export async function saveTaxRule(ctx: Ctx, d: z.infer<typeof taxRuleSchema>) {
  require(ctx, "settings.manage");
  unwrap(await ctx.supabase.from("tax_rules").insert({ ...d, notes: d.notes ?? null }).select("id").single());
}
export async function setTaxRuleActive(ctx: Ctx, id: string, active: boolean) {
  require(ctx, "settings.manage");
  unwrap(await ctx.supabase.from("tax_rules").update({ active }).eq("id", id).select("id").single());
}

export async function listExpenses(ctx: Ctx, engagementId?: string) {
  require(ctx, "finance.read");
  let q = ctx.supabase.from("expenses").select("id,spent_on,category,vendor,description,amount,tax_amount,engagement_id,reference,engagements(title)").order("spent_on", { ascending: false }).limit(500);
  if (engagementId) q = q.eq("engagement_id", engagementId);
  return unwrap(await q) as unknown as { id: string; spent_on: string; category: string; vendor: string; description: string | null; amount: string; tax_amount: string; engagement_id: string | null; reference: string | null; engagements: { title: string } | null }[];
}
export async function addExpense(ctx: Ctx, d: z.infer<typeof expenseSchema>) {
  require(ctx, "finance.write");
  unwrap(await ctx.supabase.from("expenses").insert(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v ?? null]))).select("id").single());
}

export async function listTools(ctx: Ctx) {
  requireStaff(ctx);
  if (!can(ctx, "tools.manage") && !can(ctx, "finance.read")) throw new AppError("forbidden", "You do not have permission to do this.");
  return unwrap(await ctx.supabase.from("tool_subscriptions").select("id,vendor,plan,monthly_cost,billing_cycle,renewal_date,seats,users,limits,usage_source,status,notes,tool_allocations(engagement_id,share_percent,engagements(title))").order("vendor")) as unknown as {
    id: string; vendor: string; plan: string | null; monthly_cost: string | null; billing_cycle: string; renewal_date: string | null; seats: number | null; users: string | null;
    limits: string | null; usage_source: string; status: string; notes: string | null; tool_allocations: { engagement_id: string; share_percent: string; engagements: { title: string } | null }[];
  }[];
}
export async function addTool(ctx: Ctx, d: z.infer<typeof toolSchema>) {
  require(ctx, "tools.manage");
  unwrap(await ctx.supabase.from("tool_subscriptions").insert(Object.fromEntries(Object.entries(d).map(([k, v]) => [k, v ?? null]))).select("id").single());
}
export async function setToolStatus(ctx: Ctx, id: string, status: "active" | "cancelled") {
  require(ctx, "tools.manage");
  unwrap(await ctx.supabase.from("tool_subscriptions").update({ status }).eq("id", id).select("id").single());
}
export async function allocateTool(ctx: Ctx, d: z.infer<typeof toolAllocationSchema>) {
  require(ctx, "tools.manage");
  unwrap(await ctx.supabase.from("tool_allocations").upsert(d).select("subscription_id").single());
}

// ---------------------------------------------------------------- contractor payouts
export async function unpaidContractorHours(ctx: Ctx) {
  require(ctx, "people.costs");
  return unwrap(await ctx.supabase.from("payable_hours").select("id,manpower_id,work_date,hours,rate,amount,manpower(full_name)").eq("status", "unpaid").order("work_date")) as unknown as
    { id: string; manpower_id: string; work_date: string; hours: string; rate: string | null; amount: string | null; manpower: { full_name: string } | null }[];
}
export async function payContractor(ctx: Ctx, d: z.infer<typeof payContractorSchema>) {
  require(ctx, "people.costs", "finance.write");
  return { id: unwrap(await ctx.supabase.rpc("pay_contractor", { p_manpower: d.manpower_id, p_payable_ids: d.payable_ids, p_paid_on: d.paid_on, p_reference: d.reference })) as string };
}

// ---------------------------------------------------------------- overview and profitability
export interface EngagementFinance {
  quoted: number | null; invoiced: number; credited: number; received: number; outstanding: number; direct_expenses: number; tool_cost_monthly: number;
  manpower_hours: number; manpower_cost: number; manpower_rates_missing: number; contribution: number;
}
export async function engagementFinance(ctx: Ctx, engagementId: string) {
  if (!can(ctx, "finance.read") && !can(ctx, "pricing.internal")) return null;
  return unwrap(await ctx.supabase.rpc("engagement_finance", { p_engagement: engagementId })) as EngagementFinance;
}

export async function financeOverview(ctx: Ctx) {
  require(ctx, "finance.read");
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = today.slice(0, 8) + "01";
  const [open, received, expenses] = await Promise.all([
    ctx.supabase.from("invoices").select("balance,due_date").in("status", ["issued", "partially_paid"]),
    ctx.supabase.from("payments").select("amount").gte("received_on", monthStart),
    ctx.supabase.from("expenses").select("amount,engagement_id").gte("spent_on", monthStart),
  ]);
  const o = unwrap(open) as { balance: string; due_date: string }[];
  const e = unwrap(expenses) as { amount: string; engagement_id: string | null }[];
  return {
    outstanding: o.reduce((s, r) => s + Number(r.balance), 0),
    overdue: o.filter((r) => r.due_date < today).reduce((s, r) => s + Number(r.balance), 0),
    overdueCount: o.filter((r) => r.due_date < today).length,
    receivedThisMonth: (unwrap(received) as { amount: string }[]).reduce((s, r) => s + Number(r.amount), 0),
    directCostThisMonth: e.filter((r) => r.engagement_id).reduce((s, r) => s + Number(r.amount), 0),
    overheadThisMonth: e.filter((r) => !r.engagement_id).reduce((s, r) => s + Number(r.amount), 0),
  };
}
