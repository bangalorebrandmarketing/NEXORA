import { z } from "zod";
import type { CountryCode } from "libphonenumber-js";
import { normalizePhone } from "@/lib/phone";
import { AppError } from "@/lib/result";
import { require, requireStaff, unwrap, type Ctx } from "@/server/context";
import {
  callLogSchema, followupCreateSchema, leadInputSchema, leadUpdateSchema, qualificationSchema,
  MANUAL_STATUSES, POST_QUALIFICATION_STATUSES, type LeadInput, type LeadStatus,
} from "./schemas";

export interface LeadRow {
  id: string;
  contact_name: string | null;
  company_name: string | null;
  phone_raw: string | null;
  phone_e164: string | null;
  phone_needs_correction: boolean;
  email: string | null;
  website: string | null;
  location: string | null;
  industry: string | null;
  requirement: string | null;
  original_source: string;
  source_detail: string | null;
  campaign_id: string | null;
  campaign_name: string | null;
  captured_at: string;
  priority: number;
  status: LeadStatus;
  owner_id: string | null;
  tags: string[];
  consent_marketing: boolean;
  last_activity_at: string | null;
  next_followup_at: string | null;
  qualified_at: string | null;
  qualified_by: string | null;
  lost_reason: string | null;
  merged_into_id: string | null;
  client_id: string | null;
  created_at: string;
}

const LEAD_COLUMNS =
  "id,contact_name,company_name,phone_raw,phone_e164,phone_needs_correction,email,website,location,industry,requirement,original_source,source_detail,campaign_id,campaign_name,captured_at,priority,status,owner_id,tags,consent_marketing,last_activity_at,next_followup_at,qualified_at,qualified_by,lost_reason,merged_into_id,client_id,created_at";

/** Build the database row for a new lead from validated input. Pure; unit-tested. */
export function buildLeadRow(input: LeadInput, defaultPriority: number, userId: string) {
  const phoneE164 = normalizePhone(input.phone, input.default_country as CountryCode);
  return {
    contact_name: input.contact_name ?? null,
    company_name: input.company_name ?? null,
    phone_raw: input.phone ?? null,
    phone_e164: phoneE164,
    phone_needs_correction: Boolean(input.phone && !phoneE164),
    email: input.email?.toLowerCase() ?? null,
    website: input.website ?? null,
    location: input.location ?? null,
    industry: input.industry ?? null,
    requirement: input.requirement ?? null,
    original_source: input.source,
    source_detail: input.source_detail ?? null,
    campaign_id: input.campaign_id ?? null,
    campaign_name: input.campaign_name ?? null,
    utm_source: input.utm_source ?? null,
    utm_medium: input.utm_medium ?? null,
    utm_campaign: input.utm_campaign ?? null,
    utm_term: input.utm_term ?? null,
    utm_content: input.utm_content ?? null,
    referral_partner_id: input.referral_partner_id ?? null,
    priority: input.priority ?? defaultPriority,
    owner_id: input.owner_id ?? null,
    tags: input.tags,
    consent_marketing: input.consent_marketing,
    consent_captured_at: input.consent_marketing ? new Date().toISOString() : null,
    consent_text: input.consent_text ?? null,
    created_by: userId,
  };
}

export async function sourcePriority(ctx: Ctx, code: string): Promise<number> {
  const src = unwrap(
    await ctx.supabase.from("lead_sources").select("code,default_priority,active").eq("code", code).maybeSingle(),
  ) as { default_priority: number; active: boolean } | null;
  if (!src || !src.active) throw new AppError("validation", "Unknown or inactive lead source.", { source: ["Pick a valid source."] });
  return src.default_priority;
}

export async function createLead(ctx: Ctx, raw: LeadInput) {
  requireStaff(ctx);
  require(ctx, "leads.write");
  const input = leadInputSchema.parse(raw);
  if (input.owner_id && input.owner_id !== ctx.user.id) require(ctx, "leads.assign");
  const priority = await sourcePriority(ctx, input.source);
  const row = buildLeadRow(input, priority, ctx.user.id);
  const lead = unwrap(await ctx.supabase.from("leads").insert(row).select("id").single()) as { id: string };
  const dups = unwrap(
    await ctx.supabase.from("lead_duplicate_suggestions").select("candidate_lead_id,match_reason").eq("lead_id", lead.id),
  ) as { candidate_lead_id: string; match_reason: string }[];
  return { id: lead.id, possibleDuplicates: dups };
}

export async function updateLead(ctx: Ctx, raw: z.input<typeof leadUpdateSchema>) {
  require(ctx, "leads.write");
  const input = leadUpdateSchema.parse(raw);
  const phoneE164 = normalizePhone(input.phone);
  const patch = {
    contact_name: input.contact_name ?? null,
    company_name: input.company_name ?? null,
    phone_raw: input.phone ?? null,
    phone_e164: phoneE164,
    phone_needs_correction: Boolean(input.phone && !phoneE164),
    email: input.email?.toLowerCase() ?? null,
    website: input.website ?? null,
    location: input.location ?? null,
    industry: input.industry ?? null,
    requirement: input.requirement ?? null,
    priority: input.priority,
    tags: input.tags,
  };
  const rows = unwrap(await ctx.supabase.from("leads").update(patch).eq("id", input.id).select("id")) as unknown[];
  if (rows.length === 0) throw new AppError("not_found", "Lead not found or not editable by you.");
  return { id: input.id };
}

export const leadListSchema = z.object({
  status: z.string().optional(),
  source: z.string().optional(),
  owner: z.enum(["me", "unassigned", "all"]).default("all"),
  q: z.string().trim().max(100).optional(),
  view: z.enum(["active", "lost", "archived", "all"]).default("active"),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(5).max(100).default(25),
});

export async function listLeads(ctx: Ctx, raw: z.input<typeof leadListSchema>) {
  requireStaff(ctx);
  const f = leadListSchema.parse(raw);
  let q = ctx.supabase.from("leads").select(LEAD_COLUMNS, { count: "exact" }).is("merged_into_id", null);
  if (f.view === "active") q = q.not("status", "in", "(lost,archived,converted)");
  if (f.view === "lost") q = q.eq("status", "lost");
  if (f.view === "archived") q = q.eq("status", "archived");
  if (f.status) q = q.eq("status", f.status);
  if (f.source) q = q.eq("original_source", f.source);
  if (f.owner === "me") q = q.eq("owner_id", ctx.user.id);
  if (f.owner === "unassigned") q = q.is("owner_id", null);
  if (f.q) {
    const term = f.q.replace(/[%,()]/g, " ").trim();
    if (term) {
      q = q.or(
        `contact_name.ilike.%${term}%,company_name.ilike.%${term}%,email.ilike.%${term}%,phone_e164.ilike.%${term.replace(/\s/g, "")}%`,
      );
    }
  }
  const from = (f.page - 1) * f.pageSize;
  const res = await q.order("priority", { ascending: true }).order("captured_at", { ascending: false }).range(from, from + f.pageSize - 1);
  const rows = unwrap(res) as LeadRow[];
  return { rows, total: res.count ?? rows.length, page: f.page, pageSize: f.pageSize };
}

export async function getLead(ctx: Ctx, id: string) {
  requireStaff(ctx);
  const lead = unwrap(await ctx.supabase.from("leads").select(LEAD_COLUMNS).eq("id", id).maybeSingle()) as LeadRow | null;
  if (!lead) throw new AppError("not_found", "Lead not found.");
  const [activities, calls, followups, reviews, dups] = await Promise.all([
    ctx.supabase.from("lead_activities").select("id,kind,body,metadata,actor_id,created_at").eq("lead_id", id).order("created_at", { ascending: false }).limit(200),
    ctx.supabase.from("call_logs").select("id,outcome,notes,called_at,next_followup_at,user_id,phone_dialled").eq("lead_id", id).order("called_at", { ascending: false }),
    ctx.supabase.from("followups").select("id,kind,due_at,status,note,assigned_to,completed_at,outcome_note,reminder_minutes_before").eq("lead_id", id).order("due_at"),
    ctx.supabase.from("qualification_reviews").select("*").eq("lead_id", id).order("created_at", { ascending: false }),
    ctx.supabase.from("lead_duplicate_suggestions").select("id,lead_id,candidate_lead_id,match_reason,status").or(`lead_id.eq.${id},candidate_lead_id.eq.${id}`).eq("status", "open"),
  ]);
  return {
    lead,
    activities: unwrap(activities) as { id: string; kind: string; body: string | null; metadata: Record<string, unknown>; actor_id: string | null; created_at: string }[],
    calls: unwrap(calls) as { id: string; outcome: string; notes: string | null; called_at: string; next_followup_at: string | null; user_id: string; phone_dialled: string | null }[],
    followups: unwrap(followups) as { id: string; kind: string; due_at: string; status: string; note: string | null; assigned_to: string | null; completed_at: string | null; outcome_note: string | null; reminder_minutes_before: number }[],
    reviews: unwrap(reviews) as Record<string, unknown>[],
    duplicates: unwrap(dups) as { id: string; lead_id: string; candidate_lead_id: string; match_reason: string; status: string }[],
  };
}

export async function assignLead(ctx: Ctx, leadId: string, ownerId: string | null) {
  require(ctx, "leads.write");
  if (ownerId !== ctx.user.id) require(ctx, "leads.assign");
  const rows = unwrap(await ctx.supabase.from("leads").update({ owner_id: ownerId }).eq("id", leadId).select("id")) as unknown[];
  if (rows.length === 0) throw new AppError("not_found", "Lead not found or not editable by you.");
}

export async function setLeadStatus(ctx: Ctx, leadId: string, status: LeadStatus, reason?: string) {
  require(ctx, "leads.write");
  const allowed = [...MANUAL_STATUSES, ...POST_QUALIFICATION_STATUSES] as readonly string[];
  if (!allowed.includes(status)) {
    throw new AppError("rule_violation", status === "qualified"
      ? "Use the qualification review to mark a lead qualified."
      : "This status is set by its own workflow.");
  }
  if (status === "lost" && !reason?.trim()) throw new AppError("validation", "Give a reason.", { reason: ["Required"] });
  const patch: Record<string, unknown> = { status };
  if (status === "lost") patch.lost_reason = reason!.trim();
  if (status === "archived") patch.archived_at = new Date().toISOString();
  const rows = unwrap(await ctx.supabase.from("leads").update(patch).eq("id", leadId).select("id")) as unknown[];
  if (rows.length === 0) throw new AppError("not_found", "Lead not found or not editable by you.");
}

export async function addLeadNote(ctx: Ctx, leadId: string, body: string) {
  require(ctx, "leads.write");
  const text = body.trim();
  if (!text) throw new AppError("validation", "Write a note first.", { body: ["Required"] });
  if (text.length > 4000) throw new AppError("validation", "Notes are limited to 4000 characters.");
  unwrap(await ctx.supabase.from("lead_activities").insert({ lead_id: leadId, kind: "note", body: text, actor_id: ctx.user.id }).select("id").single());
}

// ------------------------------------------------------------------ calls
export async function logCall(ctx: Ctx, raw: z.input<typeof callLogSchema>) {
  require(ctx, "calls.write");
  const input = callLogSchema.parse(raw);
  const res = await ctx.supabase
    .from("call_logs")
    .insert({
      lead_id: input.lead_id,
      user_id: ctx.user.id,
      outcome: input.outcome,
      notes: input.notes ?? null,
      phone_dialled: input.phone_dialled ?? null,
      called_at: (input.called_at ?? new Date()).toISOString(),
      next_followup_at: input.next_followup_at?.toISOString() ?? null,
      client_request_id: input.client_request_id,
    })
    .select("id")
    .single();
  // Idempotent retry from a flaky mobile connection: return the saved call.
  if (res.error?.code === "23505") {
    const existing = unwrap(
      await ctx.supabase.from("call_logs").select("id").eq("user_id", ctx.user.id).eq("client_request_id", input.client_request_id).single(),
    ) as { id: string };
    return { id: existing.id, duplicate: true };
  }
  const row = unwrap(res) as { id: string };
  return { id: row.id, duplicate: false };
}

// ------------------------------------------------------------------ follow-ups
export async function createFollowup(ctx: Ctx, raw: z.input<typeof followupCreateSchema>) {
  require(ctx, "calls.write");
  const input = followupCreateSchema.parse(raw);
  const row = unwrap(
    await ctx.supabase.from("followups").insert({
      lead_id: input.lead_id,
      kind: input.kind,
      due_at: input.due_at.toISOString(),
      reminder_minutes_before: input.reminder_minutes_before,
      note: input.note ?? null,
      assigned_to: input.assigned_to ?? ctx.user.id,
      created_by: ctx.user.id,
    }).select("id").single(),
  ) as { id: string };
  return row;
}

export async function completeFollowup(ctx: Ctx, id: string, outcomeNote?: string) {
  require(ctx, "calls.write");
  const rows = unwrap(
    await ctx.supabase.from("followups")
      .update({ status: "completed", completed_at: new Date().toISOString(), completed_by: ctx.user.id, outcome_note: outcomeNote?.trim() || null })
      .eq("id", id).eq("status", "open").select("id"),
  ) as unknown[];
  if (rows.length === 0) throw new AppError("not_found", "Follow-up not found or already closed.");
}

/** Reschedule keeps the original row (cancelled) and links the new one to it. */
export async function rescheduleFollowup(ctx: Ctx, id: string, dueAt: Date, note?: string) {
  require(ctx, "calls.write");
  const old = unwrap(
    await ctx.supabase.from("followups").select("id,lead_id,client_id,kind,assigned_to,reminder_minutes_before,note,status").eq("id", id).maybeSingle(),
  ) as { id: string; lead_id: string | null; client_id: string | null; kind: string; assigned_to: string | null; reminder_minutes_before: number; note: string | null; status: string } | null;
  if (!old || old.status !== "open") throw new AppError("not_found", "Follow-up not found or already closed.");
  const created = unwrap(
    await ctx.supabase.from("followups").insert({
      lead_id: old.lead_id, client_id: old.client_id, kind: old.kind, assigned_to: old.assigned_to,
      reminder_minutes_before: old.reminder_minutes_before, due_at: dueAt.toISOString(),
      note: note?.trim() || old.note, rescheduled_from_id: old.id, created_by: ctx.user.id,
    }).select("id").single(),
  ) as { id: string };
  unwrap(await ctx.supabase.from("followups").update({ status: "cancelled", outcome_note: `Rescheduled to ${dueAt.toISOString()}` }).eq("id", id).select("id"));
  return created;
}

export const followupRangeSchema = z.enum(["today", "week", "month", "overdue", "upcoming", "completed"]);
export type FollowupRange = z.infer<typeof followupRangeSchema>;

/** Date window for a calendar range, in the given IANA time zone offset. Pure; unit-tested. */
export function rangeWindow(range: FollowupRange, now: Date, tzOffsetMinutes = 330): { from?: Date; to?: Date } {
  const local = new Date(now.getTime() + tzOffsetMinutes * 60_000);
  const startOfLocalDay = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - tzOffsetMinutes * 60_000);
  const day = 86_400_000;
  switch (range) {
    case "today": return { from: startOfLocalDay, to: new Date(startOfLocalDay.getTime() + day) };
    case "week": return { from: startOfLocalDay, to: new Date(startOfLocalDay.getTime() + 7 * day) };
    case "month": return { from: startOfLocalDay, to: new Date(startOfLocalDay.getTime() + 31 * day) };
    case "overdue": return { to: now };
    case "upcoming": return { from: now };
    case "completed": return {};
  }
}

export async function listFollowups(ctx: Ctx, range: FollowupRange, opts: { mine?: boolean; now?: Date } = {}) {
  requireStaff(ctx);
  const now = opts.now ?? new Date();
  const w = rangeWindow(range, now);
  let q = ctx.supabase
    .from("followups")
    .select("id,kind,due_at,status,note,assigned_to,completed_at,outcome_note,lead_id,leads(id,contact_name,company_name,phone_e164,status)")
    .limit(500);
  q = range === "completed" ? q.eq("status", "completed").order("completed_at", { ascending: false }) : q.eq("status", "open").order("due_at");
  if (w.from) q = q.gte("due_at", w.from.toISOString());
  if (w.to) q = q.lt("due_at", w.to.toISOString());
  if (opts.mine) q = q.eq("assigned_to", ctx.user.id);
  return unwrap(await q) as unknown as {
    id: string; kind: string; due_at: string; status: string; note: string | null; assigned_to: string | null;
    completed_at: string | null; outcome_note: string | null; lead_id: string | null;
    leads: { id: string; contact_name: string | null; company_name: string | null; phone_e164: string | null; status: string } | null;
  }[];
}

// ------------------------------------------------------------------ qualification
export async function submitQualification(ctx: Ctx, raw: z.input<typeof qualificationSchema>) {
  requireStaff(ctx);
  require(ctx, "leads.qualify");
  const input = qualificationSchema.parse(raw);
  if (input.decision === "approved" && Object.values(input.criteria).some((v) => !v)) {
    throw new AppError("rule_violation", "Every qualification criterion must be met to approve.");
  }
  if (input.decision !== "approved" && !input.reason) {
    throw new AppError("validation", "Give a reason for this decision.", { reason: ["Required"] });
  }
  return unwrap(
    await ctx.supabase.rpc("submit_qualification_review", {
      p_lead_id: input.lead_id,
      p_decision: input.decision,
      p_criteria: input.criteria,
      p_reason: input.reason ?? null,
      p_criteria_notes: input.criteria_notes,
    }),
  );
}

export async function reopenLead(ctx: Ctx, leadId: string, reason: string) {
  require(ctx, "leads.write");
  if (!reason.trim()) throw new AppError("validation", "Give a reason for reopening.", { reason: ["Required"] });
  return unwrap(await ctx.supabase.rpc("reopen_lead", { p_lead_id: leadId, p_reason: reason.trim() }));
}

// ------------------------------------------------------------------ duplicates
export async function listOpenDuplicates(ctx: Ctx) {
  requireStaff(ctx);
  return unwrap(
    await ctx.supabase.from("lead_duplicate_suggestions")
      .select("id,match_reason,created_at,lead:leads!lead_duplicate_suggestions_lead_id_fkey(id,contact_name,company_name,phone_e164,email,original_source,captured_at,status),candidate:leads!lead_duplicate_suggestions_candidate_lead_id_fkey(id,contact_name,company_name,phone_e164,email,original_source,captured_at,status)")
      .eq("status", "open").order("created_at", { ascending: false }).limit(200),
  ) as unknown as {
    id: string; match_reason: string; created_at: string;
    lead: Pick<LeadRow, "id" | "contact_name" | "company_name" | "phone_e164" | "email" | "original_source" | "captured_at" | "status">;
    candidate: Pick<LeadRow, "id" | "contact_name" | "company_name" | "phone_e164" | "email" | "original_source" | "captured_at" | "status">;
  }[];
}

export async function dismissDuplicate(ctx: Ctx, suggestionId: string) {
  require(ctx, "leads.merge");
  unwrap(
    await ctx.supabase.from("lead_duplicate_suggestions")
      .update({ status: "dismissed", reviewed_by: ctx.user.id, reviewed_at: new Date().toISOString() })
      .eq("id", suggestionId).select("id"),
  );
}

export async function mergeLeads(ctx: Ctx, survivorId: string, mergedId: string, reason?: string) {
  require(ctx, "leads.merge");
  return unwrap(await ctx.supabase.rpc("merge_leads", { p_survivor_id: survivorId, p_merged_id: mergedId, p_reason: reason ?? null }));
}
