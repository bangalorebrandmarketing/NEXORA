import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serverEnv } from "@/lib/server-env";
import { AppError } from "@/lib/result";
import { require, unwrap, type Ctx } from "@/server/context";
import { healthState, missingCredentials, REQUIREMENTS, type HealthState, type ProviderKey } from "./status";
import { graphLeadFetcher, mapMetaLead, processMetaWebhook, type LeadgenNotice } from "./meta";

export interface ConnectionView {
  id: string;
  provider: ProviderKey;
  display_name: string;
  enabled: boolean;
  state: HealthState;
  missing: string[];
  optional: string[];
  webhookUrl: string | null;
  note: string;
  last_verified_at: string | null;
  last_event_at: string | null;
  last_error: string | null;
  last_error_at: string | null;
  token_expires_at: string | null;
}

export async function listConnections(ctx: Ctx): Promise<ConnectionView[]> {
  require(ctx, "integrations.read");
  const rows = unwrap(
    await ctx.supabase
      .from("integration_connections")
      .select("id,provider,display_name,enabled,last_verified_at,last_event_at,last_error,last_error_at,token_expires_at")
      .eq("account_ref", "default")
      .order("provider"),
  ) as Omit<ConnectionView, "state" | "missing" | "optional" | "webhookUrl" | "note">[];
  const base = serverEnv().APP_BASE_URL.replace(/\/$/, "");
  return rows.map((r) => {
    const req = REQUIREMENTS[r.provider];
    return {
      ...r,
      state: healthState(r.provider, r),
      missing: missingCredentials(r.provider) as string[],
      optional: (req.optional ?? []) as string[],
      webhookUrl: req.webhookPath ? base + req.webhookPath : null,
      note: req.note,
    };
  });
}

export async function recentEvents(ctx: Ctx, limit = 30) {
  require(ctx, "integrations.read");
  return unwrap(
    await ctx.supabase
      .from("webhook_events")
      .select("id,provider,external_id,event_type,status,test_mode,attempts,error,lead_id,received_at,processed_at")
      .order("received_at", { ascending: false })
      .limit(limit),
  ) as {
    id: string; provider: ProviderKey; external_id: string; event_type: string; status: string; test_mode: boolean;
    attempts: number; error: string | null; lead_id: string | null; received_at: string; processed_at: string | null;
  }[];
}

/**
 * Live test connection: one read-only Graph call with the server's token.
 * Only a successful call sets last_verified_at. Nothing is sent to anyone.
 */
export async function testConnection(ctx: Ctx, admin: SupabaseClient | null, provider: ProviderKey, fetchImpl: typeof fetch = fetch) {
  require(ctx, "integrations.manage");
  const missing = missingCredentials(provider);
  if (missing.length) throw new AppError("rule_violation", `Awaiting credentials: set ${missing.join(", ")} on the server.`);
  if (provider === "website_form") return { ok: true, detail: "The website endpoint is ready." };
  if (provider === "google_ads") throw new AppError("rule_violation", "Google Ads sync is not built yet; use the website form or CSV import.");
  if (!admin) throw new AppError("rule_violation", "SUPABASE_SERVICE_ROLE_KEY is not configured.");
  const env = serverEnv();
  const node = provider === "meta_lead_ads" ? env.META_PAGE_ID! : env.WHATSAPP_PHONE_NUMBER_ID!;
  const fields = provider === "meta_lead_ads" ? "id,name" : "id,display_phone_number,verified_name";
  const url = new URL(`https://graph.facebook.com/${env.META_GRAPH_VERSION}/${encodeURIComponent(node)}`);
  url.searchParams.set("fields", fields);
  const now = new Date().toISOString();
  try {
    const res = await fetchImpl(url, { headers: { Authorization: `Bearer ${env.META_ACCESS_TOKEN}` }, signal: AbortSignal.timeout(10_000) });
    const body = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: { message?: string } };
    if (!res.ok || body.error) throw new Error(body.error?.message ?? `HTTP ${res.status}`);
    await admin.from("integration_connections").update({ last_verified_at: now, last_error: null, last_error_at: null })
      .eq("provider", provider).eq("account_ref", "default");
    const label = String(body.name ?? body.verified_name ?? body.display_phone_number ?? body.id ?? node);
    return { ok: true, detail: `Connected to ${label}.` };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await admin.from("integration_connections").update({ last_error: `Test connection: ${message}`.slice(0, 500), last_error_at: now })
      .eq("provider", provider).eq("account_ref", "default");
    throw new AppError("rule_violation", `Test connection failed: ${message}`);
  }
}

// Sample bodies follow the shapes in Meta's published webhook references.
const SAMPLE_NOTICE: LeadgenNotice = { leadgen_id: "000000000000", page_id: "000", form_id: "000", ad_id: "000", created_time: 1766640000 };

/**
 * Test mode: run a documented sample through the same parser and mapper and
 * show what NEXORA would save. Writes only a test-flagged ledger row; never a lead.
 */
export async function runTestEvent(ctx: Ctx, admin: SupabaseClient | null, provider: ProviderKey) {
  require(ctx, "integrations.manage");
  if (!admin) throw new AppError("rule_violation", "SUPABASE_SERVICE_ROLE_KEY is not configured.");
  let preview: Record<string, unknown>;
  if (provider === "meta_lead_ads") {
    const mapped = mapMetaLead(
      { id: SAMPLE_NOTICE.leadgen_id, campaign_name: "Test campaign", field_data: [
        { name: "full_name", values: ["Test Lead"] }, { name: "phone_number", values: ["+919800000000"] }, { name: "email", values: ["test@example.com"] },
      ] },
      SAMPLE_NOTICE,
    );
    preview = { source: mapped.source, contact_name: mapped.contact_name, phone: mapped.phone, email: mapped.email, campaign_name: mapped.campaign_name, status: "new (never qualified automatically)" };
  } else if (provider === "whatsapp") {
    preview = { stored_as: "conversation message", classification: "unreviewed", linked_lead: "none until a person links or creates one" };
  } else if (provider === "website_form") {
    preview = { source: "website", consent: "required", spam_checks: ["honeypot", "time-to-submit", "per-IP rate limit", "link count"] };
  } else {
    throw new AppError("rule_violation", "Google Ads sync is not built yet.");
  }
  const externalId = `test-${provider}-${Date.now()}`;
  unwrap(
    await admin.from("webhook_events").insert({
      provider, external_id: externalId, event_type: "test", signature_valid: false, test_mode: true,
      payload: { preview, requested_by: ctx.user.id }, status: "ignored", processed_at: new Date().toISOString(),
    }).select("id"),
  );
  return { preview };
}

/** Manual recovery for a failed Lead Ads event (idempotent: the ledger prevents a second lead). */
export async function retryEvent(ctx: Ctx, admin: SupabaseClient | null, id: string) {
  require(ctx, "integrations.manage");
  if (!admin) throw new AppError("rule_violation", "SUPABASE_SERVICE_ROLE_KEY is not configured.");
  const ev = unwrap(await ctx.supabase.from("webhook_events").select("provider,status,payload").eq("id", id).single()) as {
    provider: ProviderKey; status: string; payload: LeadgenNotice;
  };
  if (ev.status !== "failed") throw new AppError("rule_violation", "Only failed events can be retried.");
  if (ev.provider !== "meta_lead_ads") throw new AppError("rule_violation", "Retry is available for Lead Ads events; WhatsApp and website events are retried by their sender.");
  const env = serverEnv();
  const fetchLead = env.META_ACCESS_TOKEN ? graphLeadFetcher({ accessToken: env.META_ACCESS_TOKEN, version: env.META_GRAPH_VERSION }) : null;
  const body = { object: "page", entry: [{ changes: [{ field: "leadgen", value: ev.payload }] }] };
  const r = await processMetaWebhook(admin, body, { fetchLead, signatureValid: true });
  if (r.failed) throw new AppError("rule_violation", "Retry failed again. See the event error.");
  return { created: r.created.length };
}
