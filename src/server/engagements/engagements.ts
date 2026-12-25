import "server-only";
import type { z } from "zod";
import { AppError } from "@/lib/result";
import { require, requireStaff, unwrap, type Ctx } from "@/server/context";
import type { amendmentSchema, clientDecisionSchema, commitmentSchema, delaySchema, deliverableSchema, engagementCreateSchema } from "./schemas";

export interface EngagementRow {
  id: string; client_id: string; agreement_id: string | null; quotation_id: string | null; type: "one_time" | "retainer"; title: string; status: string;
  scope: string | null; exclusions: string | null; acceptance_criteria: string | null; start_date: string; original_end_date: string; revised_end_date: string | null;
  period_frequency: string | null; custom_period_days: number | null; unused_policy: string | null; renewal_rule: string | null; billing_frequency: string | null;
  payment_condition: string | null; payment_condition_met_at: string | null; payment_condition_evidence: string | null; manager_id: string | null; created_at: string;
}
export interface DeliverableRow {
  id: string; period_id: string | null; title: string; kind: string; status: string; original_due_date: string | null; revised_due_date: string | null;
  client_decision_due: string | null; revision_count: number; last_client_note: string | null; carried_from_id: string | null; delivered_at: string | null;
}
export interface PeriodRow { id: string; seq: number; start_date: string; end_date: string; status: string }

export async function listEngagements(ctx: Ctx, clientId?: string) {
  require(ctx, "engagements.read");
  let q = ctx.supabase.from("engagements").select("id,client_id,type,title,status,start_date,original_end_date,revised_end_date,clients(display_name)").order("created_at", { ascending: false }).limit(500);
  if (clientId) q = q.eq("client_id", clientId);
  return unwrap(await q) as unknown as (Pick<EngagementRow, "id" | "client_id" | "type" | "title" | "status" | "start_date" | "original_end_date" | "revised_end_date"> & { clients: { display_name: string } | null })[];
}

export async function getEngagement(ctx: Ctx, id: string) {
  require(ctx, "engagements.read");
  const e = unwrap(await ctx.supabase.from("engagements").select("*").eq("id", id).maybeSingle()) as EngagementRow | null;
  if (!e) throw new AppError("not_found", "Engagement not found.");
  const [client, commitments, periods, deliverables, delays, amendments, agreements] = await Promise.all([
    ctx.supabase.from("clients").select("id,display_name").eq("id", e.client_id).single(),
    ctx.supabase.from("engagement_commitments").select("id,name,kind,quantity,due_anchor,due_offset_days,review_days,service_id").eq("engagement_id", id).order("position").order("name"),
    ctx.supabase.from("retainer_periods").select("id,seq,start_date,end_date,status").eq("engagement_id", id).order("seq"),
    ctx.supabase.from("deliverables").select("id,period_id,title,kind,status,original_due_date,revised_due_date,client_decision_due,revision_count,last_client_note,carried_from_id,delivered_at").eq("engagement_id", id).order("original_due_date").order("title"),
    ctx.supabase.from("delay_records").select("id,deliverable_id,cause,days_late,description,proposed_new_date,status,created_at").eq("engagement_id", id).order("created_at", { ascending: false }),
    ctx.supabase.from("engagement_amendments").select("id,kind,reason,effective_date,new_end_date,evidence,created_at").eq("engagement_id", id).order("created_at", { ascending: false }),
    ctx.user.permissions.has("agreements.read")
      ? ctx.supabase.from("agreements").select("id,number,title,status").eq("client_id", e.client_id).eq("status", "signed")
      : Promise.resolve({ data: [], error: null }),
  ]);
  return {
    engagement: e,
    client: unwrap(client) as { id: string; display_name: string },
    commitments: unwrap(commitments) as { id: string; name: string; kind: string; quantity: number; due_anchor: string; due_offset_days: number; review_days: number }[],
    periods: unwrap(periods) as PeriodRow[],
    deliverables: unwrap(deliverables) as DeliverableRow[],
    delays: unwrap(delays) as { id: string; deliverable_id: string | null; cause: string; days_late: number; description: string; proposed_new_date: string | null; status: string; created_at: string }[],
    amendments: unwrap(amendments) as { id: string; kind: string; reason: string; effective_date: string; new_end_date: string | null; evidence: string | null; created_at: string }[],
    signedAgreements: unwrap(agreements) as { id: string; number: string | null; title: string; status: string }[],
  };
}

export async function createEngagement(ctx: Ctx, d: z.infer<typeof engagementCreateSchema>) {
  require(ctx, "engagements.write");
  const row = { ...d, period_frequency: d.type === "retainer" ? d.period_frequency : null, unused_policy: d.type === "retainer" ? d.unused_policy : null,
    custom_period_days: d.period_frequency === "custom" ? d.custom_period_days : null, created_by: ctx.user.id };
  return unwrap(await ctx.supabase.from("engagements").insert(row).select("id").single()) as { id: string };
}

export async function setReviewState(ctx: Ctx, id: string, status: "draft" | "commercial_review" | "sent") {
  require(ctx, "engagements.write");
  unwrap(await ctx.supabase.from("engagements").update({ status }).eq("id", id).select("id").single());
}

export async function addCommitment(ctx: Ctx, d: z.infer<typeof commitmentSchema>) {
  require(ctx, "engagements.write");
  return unwrap(await ctx.supabase.from("engagement_commitments").insert(d).select("id").single()) as { id: string };
}
export async function removeCommitment(ctx: Ctx, id: string) {
  require(ctx, "engagements.write");
  unwrap(await ctx.supabase.from("engagement_commitments").delete().eq("id", id).select("id").single());
}

export async function markSigned(ctx: Ctx, id: string, agreementId: string) {
  require(ctx, "engagements.write");
  unwrap(await ctx.supabase.rpc("mark_engagement_signed", { p_id: id, p_agreement_id: agreementId }));
}
export async function confirmPayment(ctx: Ctx, id: string, evidence: string) {
  requireStaff(ctx);
  unwrap(await ctx.supabase.rpc("confirm_payment_condition", { p_id: id, p_evidence: evidence }));
}
export async function activate(ctx: Ctx, id: string) {
  require(ctx, "engagements.write");
  return { periods: unwrap(await ctx.supabase.rpc("activate_engagement", { p_id: id })) as number };
}

export async function addDeliverable(ctx: Ctx, d: z.infer<typeof deliverableSchema>) {
  require(ctx, "engagements.write");
  return unwrap(await ctx.supabase.from("deliverables").insert(d).select("id").single()) as { id: string };
}
export async function moveDeliverable(ctx: Ctx, id: string, to: string) {
  require(ctx, "engagements.write");
  unwrap(await ctx.supabase.from("deliverables").update({ status: to }).eq("id", id).select("id").single());
}
/** Staff record a decision the client gave by email/call (note required), or a portal client decides. */
export async function clientDecide(ctx: Ctx, d: z.infer<typeof clientDecisionSchema>) {
  unwrap(await ctx.supabase.rpc("client_decide_deliverable", { p_id: d.id, p_approve: d.approve, p_note: d.note }));
}

export async function recordDelay(ctx: Ctx, d: z.infer<typeof delaySchema>) {
  require(ctx, "engagements.write");
  return unwrap(await ctx.supabase.from("delay_records").insert({ ...d, created_by: ctx.user.id }).select("id").single()) as { id: string };
}
export async function decideDelay(ctx: Ctx, id: string, accept: boolean) {
  require(ctx, "engagements.approve");
  unwrap(await ctx.supabase.rpc("decide_delay", { p_id: id, p_accept: accept }));
}
export async function amend(ctx: Ctx, d: z.infer<typeof amendmentSchema>) {
  require(ctx, "engagements.approve");
  return { id: unwrap(await ctx.supabase.rpc("amend_engagement", { p_id: d.engagement_id, p_kind: d.kind, p_reason: d.reason, p_effective: d.effective_date, p_new_end: d.new_end_date, p_evidence: d.evidence ?? null })) as string };
}
export async function closePeriod(ctx: Ctx, id: string) {
  require(ctx, "engagements.write");
  return unwrap(await ctx.supabase.rpc("close_retainer_period", { p_period_id: id })) as { carried_forward: number; expired: number };
}
export async function resolveUnused(ctx: Ctx, id: string, action: "expire" | "carry_forward") {
  require(ctx, "engagements.approve");
  unwrap(await ctx.supabase.rpc("resolve_unused_deliverable", { p_id: id, p_action: action }));
}

/** Portal: deliverables waiting for this client's decision (RLS limits rows to the client's own, client-visible items). */
export async function portalReviews(ctx: Ctx) {
  return unwrap(await ctx.supabase.from("deliverables").select("id,title,kind,client_decision_due,last_client_note,engagements(title)").eq("status", "awaiting_client").order("client_decision_due")) as unknown as
    { id: string; title: string; kind: string; client_decision_due: string | null; last_client_note: string | null; engagements: { title: string } | null }[];
}
