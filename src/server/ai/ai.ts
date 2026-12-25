import "server-only";
import { AppError } from "@/lib/result";
import { serverEnv, type ServerEnv } from "@/lib/server-env";
import { can, require, requireStaff, unwrap, type Ctx } from "@/server/context";
import { CLAUDE_REQUIRED, OLLAMA_REQUIRED, callClaude, callOllama, ollamaHealth, type Provider } from "./providers";
import { buildPrompt, checkBusinessRules, jsonSchemas, parseOutput, type AiPurpose } from "./tasks";

export interface AiSettings {
  default_provider: "ollama" | "claude" | "off";
  claude_allowed: boolean;
  redact_contacts_for_cloud: boolean;
  claude_monthly_token_budget: number;
}
type Choice = { ok: true; provider: Provider } | { ok: false; status: "disabled" | "awaiting_credentials" | "over_budget"; provider: Provider | "none"; message: string };

/** Pick the provider for one request. Claude only when an admin allowed cloud AI, it is configured, and budget remains. */
export function chooseProvider(s: AiSettings, env: ServerEnv, requested: Provider | undefined, claudeTokensThisMonth: number): Choice {
  if (s.default_provider === "off") return { ok: false, status: "disabled", provider: "none", message: "AI is turned off in Settings." };
  const provider: Provider = requested ?? (s.default_provider === "claude" ? "claude" : "ollama");
  if (provider === "claude") {
    if (!s.claude_allowed) return { ok: false, status: "disabled", provider: "claude", message: "Cloud AI (Claude) is not allowed by BBM's data-sharing setting." };
    const miss = CLAUDE_REQUIRED.filter((k) => !env[k]);
    if (miss.length) return { ok: false, status: "awaiting_credentials", provider: "claude", message: `Awaiting credentials (${miss.join(", ")}). Nothing was sent.` };
    if (claudeTokensThisMonth >= s.claude_monthly_token_budget)
      return { ok: false, status: "over_budget", provider: "claude", message: "This month's Claude token budget is used up (set it in Settings, AI)." };
    return { ok: true, provider };
  }
  const miss = OLLAMA_REQUIRED.filter((k) => !env[k]);
  if (miss.length) return { ok: false, status: "awaiting_credentials", provider: "ollama", message: `Awaiting credentials (${miss.join(", ")}). Nothing was sent.` };
  return { ok: true, provider };
}

const fmt = (d: string | null | undefined) => (d ? new Date(d).toISOString().slice(0, 16).replace("T", " ") : "");

/** Build the minimum data the task needs, read through the caller's own permissions (RLS). */
async function buildContext(ctx: Ctx, purpose: AiPurpose, entityId: string): Promise<{ entityType: string; data: string; lead?: { id: string; email: string | null } }> {
  if (purpose === "lead_summary" || purpose === "email_draft") {
    const lead = unwrap(await ctx.supabase.from("leads")
      .select("id,contact_name,company_name,email,industry,requirement,original_source,status,captured_at,last_activity_at,next_followup_at,location")
      .eq("id", entityId).maybeSingle()) as Record<string, string | null> | null;
    if (!lead) throw new AppError("not_found", "Lead not found.");
    const [calls, acts, wa] = await Promise.all([
      ctx.supabase.from("call_logs").select("outcome,notes,called_at").eq("lead_id", entityId).order("called_at", { ascending: false }).limit(10),
      ctx.supabase.from("lead_activities").select("kind,body,created_at").eq("lead_id", entityId).in("kind", ["note", "email", "meeting", "whatsapp"]).order("created_at", { ascending: false }).limit(10),
      ctx.supabase.from("whatsapp_contacts").select("whatsapp_conversations(whatsapp_messages(direction,body,sent_at))").eq("lead_id", entityId).limit(1),
    ]);
    const msgs = ((unwrap(wa) as unknown as { whatsapp_conversations: { whatsapp_messages: { direction: string; body: string | null; sent_at: string }[] }[] | { whatsapp_messages: { direction: string; body: string | null; sent_at: string }[] } | null }[])[0]?.whatsapp_conversations);
    const waList = (Array.isArray(msgs) ? msgs.flatMap((c) => c.whatsapp_messages) : msgs?.whatsapp_messages ?? [])
      .filter((m) => m.body).sort((a, b) => b.sent_at.localeCompare(a.sent_at)).slice(0, 20);
    const parts = [
      `Lead: ${lead.contact_name ?? ""} at ${lead.company_name ?? ""}; industry ${lead.industry ?? "unknown"}; location ${lead.location ?? "unknown"}`,
      `Source: ${lead.original_source}; status: ${lead.status}; captured ${fmt(lead.captured_at)}; next follow-up ${fmt(lead.next_followup_at) || "none"}`,
      `Stated requirement: ${lead.requirement ?? "not recorded"}`,
      "Calls (newest first):", ...(unwrap(calls) as { outcome: string; notes: string | null; called_at: string }[]).map((c) => `- ${fmt(c.called_at)} ${c.outcome}: ${c.notes ?? ""}`),
      "Notes and activity:", ...(unwrap(acts) as { kind: string; body: string | null; created_at: string }[]).map((a) => `- ${fmt(a.created_at)} ${a.kind}: ${a.body ?? ""}`),
      "WhatsApp (newest first):", ...waList.map((m) => `- ${fmt(m.sent_at)} ${m.direction === "inbound" ? "prospect" : "BBM"}: ${m.body}`),
    ];
    return { entityType: "lead", data: parts.join("\n"), lead: { id: lead.id!, email: lead.email } };
  }
  if (purpose === "discovery_extract") {
    const d = unwrap(await ctx.supabase.from("discovery_records").select("title,meeting_at,notes,questions,actions,next_steps").eq("id", entityId).maybeSingle()) as Record<string, string | null> | null;
    if (!d) throw new AppError("not_found", "Discovery record not found.");
    return { entityType: "discovery", data: [`Meeting: ${d.title} ${fmt(d.meeting_at)}`, `Notes:\n${d.notes ?? ""}`, `Questions:\n${d.questions ?? ""}`, `Actions:\n${d.actions ?? ""}`, `Next steps:\n${d.next_steps ?? ""}`].join("\n") };
  }
  // engagement_health: figures only. No prices, costs or rates are read.
  const e = unwrap(await ctx.supabase.from("engagements").select("id,title,type,status,start_date,original_end_date,revised_end_date").eq("id", entityId).maybeSingle()) as Record<string, string | null> | null;
  if (!e) throw new AppError("not_found", "Engagement not found.");
  const today = new Date().toISOString().slice(0, 10);
  const [tasks, hours, dels, delays] = await Promise.all([
    ctx.supabase.from("tasks").select("status,planned_hours,due_date").eq("engagement_id", entityId),
    ctx.supabase.from("timesheet_entries").select("hours,status").eq("engagement_id", entityId).in("status", ["submitted", "approved"]),
    ctx.supabase.from("deliverables").select("status,original_due_date,revised_due_date,client_decision_due").eq("engagement_id", entityId),
    ctx.supabase.from("delay_records").select("cause,days_late,status").eq("engagement_id", entityId),
  ]);
  const t = unwrap(tasks) as { status: string; planned_hours: string; due_date: string | null }[];
  const h = unwrap(hours) as { hours: string; status: string }[];
  const dl = unwrap(dels) as { status: string; original_due_date: string | null; revised_due_date: string | null; client_decision_due: string | null }[];
  const dy = unwrap(delays) as { cause: string; days_late: number; status: string }[];
  const open = (s: string) => !["done", "cancelled"].includes(s);
  const delivered = ["approved", "publishing", "delivered", "closed"];
  const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
  const lines = [
    `Engagement: ${e.title} (${e.type}), status ${e.status}, ${e.start_date} to ${e.revised_end_date ?? e.original_end_date}${e.revised_end_date ? ` (originally ${e.original_end_date})` : ""}; today ${today}`,
    `Tasks: ${t.length} total, ${t.filter((x) => x.status === "done").length} done, ${t.filter((x) => x.status === "blocked").length} blocked, ${t.filter((x) => open(x.status) && x.due_date && x.due_date < today).length} overdue`,
    `Hours: planned ${sum(t.map((x) => Number(x.planned_hours))).toFixed(1)}, logged ${sum(h.map((x) => Number(x.hours))).toFixed(1)} (submitted or approved)`,
    `Deliverables: ${dl.length} total, ${dl.filter((x) => delivered.includes(x.status)).length} approved or delivered, ${dl.filter((x) => x.status === "awaiting_client").length} awaiting client decision, ${dl.filter((x) => x.client_decision_due && x.client_decision_due < today && x.status === "awaiting_client").length} client decisions overdue, ${dl.filter((x) => !delivered.includes(x.status) && !["cancelled", "expired", "carried_forward"].includes(x.status) && (x.revised_due_date ?? x.original_due_date ?? "9999") < today).length} past due date`,
    `Delays: ${dy.length} recorded (${dy.filter((x) => x.cause.startsWith("client")).length} caused by client), longest ${Math.max(0, ...dy.map((x) => x.days_late))} days`,
  ];
  return { entityType: "engagement", data: lines.join("\n") };
}

export async function aiSettings(ctx: Ctx): Promise<AiSettings> {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("ai_settings").select("default_provider,claude_allowed,redact_contacts_for_cloud,claude_monthly_token_budget").single()) as AiSettings;
}

export interface AiRunResult { id: string; status: string; message: string | null; output: unknown; provider: string; model: string | null }

/**
 * The AI gateway: permission → minimum data through the caller's RLS → provider choice → structured output
 * validation → business rules → logged draft for a person to review. Nothing is written to the record.
 */
export async function runAi(
  ctx: Ctx, input: { purpose: AiPurpose; entityId: string; request?: string; provider?: Provider },
  deps: { fetchImpl?: typeof fetch; env?: ServerEnv } = {},
): Promise<AiRunResult> {
  requireStaff(ctx);
  require(ctx, "ai.use");
  const env = deps.env ?? serverEnv();
  const settings = await aiSettings(ctx);
  const { entityType, data } = await buildContext(ctx, input.purpose, input.entityId);
  const used = Number(unwrap(await ctx.supabase.rpc("ai_claude_tokens_this_month")) ?? 0);
  const choice = chooseProvider(settings, env, input.provider, used);
  const redact = choice.ok && choice.provider === "claude" && settings.redact_contacts_for_cloud;
  const prompt = buildPrompt(input.purpose, data, { request: input.request, redact });
  const log = async (row: Record<string, unknown>) =>
    (unwrap(await ctx.supabase.from("ai_requests").insert({
      user_id: ctx.user.id, purpose: input.purpose, entity_type: entityType, entity_id: input.entityId,
      input_chars: prompt.chars, redacted: redact, ...row,
    }).select("id").single()) as { id: string }).id;

  if (!choice.ok) {
    const id = await log({ provider: choice.provider, status: choice.status, error: choice.message });
    return { id, status: choice.status, message: choice.message, output: null, provider: choice.provider, model: null };
  }
  const started = Date.now();
  const call = choice.provider === "claude" ? callClaude : callOllama;
  const res = await call(prompt, jsonSchemas[input.purpose], deps.fetchImpl ?? fetch, env);
  const latency = Date.now() - started;
  if (!res.ok) {
    const id = await log({ provider: choice.provider, status: "failed", error: res.error.slice(0, 1000), latency_ms: latency });
    return { id, status: "failed", message: "The AI service did not answer. Nothing was changed.", output: null, provider: choice.provider, model: null };
  }
  const usage = { provider: choice.provider, model: res.model, input_tokens: res.inputTokens, output_tokens: res.outputTokens, latency_ms: latency };
  const parsed = parseOutput(input.purpose, res.raw);
  const rule = parsed.ok ? checkBusinessRules(input.purpose, parsed.value, data) : parsed.error;
  if (!parsed.ok || rule) {
    const id = await log({ ...usage, status: "rejected", error: rule });
    return { id, status: "rejected", message: `The AI answer was rejected: ${rule}`, output: null, provider: choice.provider, model: res.model };
  }
  const id = await log({ ...usage, status: "succeeded", output: parsed.value });
  return { id, status: "succeeded", message: null, output: parsed.value, provider: choice.provider, model: res.model };
}

export async function reviewAi(ctx: Ctx, id: string, review: "used" | "discarded") {
  requireStaff(ctx);
  unwrap(await ctx.supabase.from("ai_requests").update({ review }).eq("id", id).eq("user_id", ctx.user.id).select("id").single());
}

/** A person turns an AI email suggestion into an ordinary draft; it still needs approval before anything is sent. */
export async function emailFromSuggestion(ctx: Ctx, id: string) {
  requireStaff(ctx);
  require(ctx, "comms.draft");
  const r = unwrap(await ctx.supabase.from("ai_requests").select("id,purpose,entity_id,status,review,output").eq("id", id).eq("user_id", ctx.user.id).maybeSingle()) as
    { id: string; purpose: string; entity_id: string; status: string; review: string; output: { subject: string; body: string } | null } | null;
  if (!r || r.purpose !== "email_draft" || r.status !== "succeeded" || !r.output) throw new AppError("not_found", "Suggestion not found.");
  if (r.review !== "pending") throw new AppError("conflict", "This suggestion was already reviewed.");
  const lead = unwrap(await ctx.supabase.from("leads").select("email,client_id").eq("id", r.entity_id).maybeSingle()) as { email: string | null; client_id: string | null } | null;
  if (!lead) throw new AppError("not_found", "Lead not found.");
  const draft = unwrap(await ctx.supabase.from("email_drafts").insert({
    channel: "email", purpose: "other", lead_id: r.entity_id, client_id: lead.client_id, to_addresses: lead.email ? [lead.email] : [],
    subject: r.output.subject, body: r.output.body, created_by: ctx.user.id,
  }).select("id").single()) as { id: string };
  await reviewAi(ctx, id, "used");
  return draft;
}

export async function recentAi(ctx: Ctx, entityType: string, entityId: string, limit = 5) {
  requireStaff(ctx);
  if (!can(ctx, "ai.use")) return [];
  return unwrap(await ctx.supabase.from("ai_requests")
    .select("id,purpose,provider,model,status,error,output,review,created_at")
    .eq("entity_type", entityType).eq("entity_id", entityId).eq("user_id", ctx.user.id)
    .order("created_at", { ascending: false }).limit(limit)) as {
    id: string; purpose: AiPurpose; provider: string; model: string | null; status: string; error: string | null; output: unknown; review: string; created_at: string;
  }[];
}

export async function aiOverview(ctx: Ctx) {
  requireStaff(ctx);
  require(ctx, "settings.manage");
  const env = serverEnv();
  const [settings, used, recent] = await Promise.all([
    aiSettings(ctx),
    ctx.supabase.rpc("ai_claude_tokens_this_month"),
    ctx.supabase.from("ai_requests").select("id,purpose,provider,model,status,input_tokens,output_tokens,latency_ms,review,created_at,error, profiles:user_id(full_name)")
      .order("created_at", { ascending: false }).limit(50),
  ]);
  return {
    settings,
    claudeTokensThisMonth: Number(unwrap(used) ?? 0),
    ollamaConfigured: OLLAMA_REQUIRED.every((k) => env[k]),
    claudeConfigured: CLAUDE_REQUIRED.every((k) => env[k]),
    ollamaModel: env.OLLAMA_MODEL ?? null,
    claudeModel: env.ANTHROPIC_MODEL ?? null,
    recent: unwrap(recent) as unknown as {
      id: string; purpose: string; provider: string; model: string | null; status: string; input_tokens: number | null; output_tokens: number | null;
      latency_ms: number | null; review: string; created_at: string; error: string | null; profiles: { full_name: string } | null;
    }[],
  };
}

export async function saveAiSettings(ctx: Ctx, s: AiSettings) {
  requireStaff(ctx);
  require(ctx, "settings.manage");
  unwrap(await ctx.supabase.from("ai_settings").update({ ...s, updated_by: ctx.user.id, updated_at: new Date().toISOString() }).eq("id", true).select("id").single());
}

export async function testOllama(ctx: Ctx) {
  requireStaff(ctx);
  require(ctx, "settings.manage");
  return ollamaHealth();
}
