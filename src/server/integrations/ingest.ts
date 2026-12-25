import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePhone } from "@/lib/phone";

export type Provider = "meta_lead_ads" | "whatsapp" | "website_form" | "google_ads";

export interface ClaimedEvent {
  id: string;
  /** true when this external id was already processed (a replay): do nothing. */
  duplicate: boolean;
}

/**
 * Claim a webhook event by provider + external id. A replay of a processed
 * event returns duplicate=true. A replay of a failed event is re-claimed so the
 * provider's own retry can finish the work, and its attempt count goes up.
 */
export async function claimEvent(
  admin: SupabaseClient,
  e: { provider: Provider; externalId: string; eventType: string; signatureValid: boolean; testMode?: boolean; payload: unknown },
): Promise<ClaimedEvent> {
  const ins = await admin
    .from("webhook_events")
    .insert({
      provider: e.provider,
      external_id: e.externalId,
      event_type: e.eventType,
      signature_valid: e.signatureValid,
      test_mode: e.testMode ?? false,
      payload: e.payload,
    })
    .select("id")
    .single();
  if (!ins.error) return { id: ins.data.id, duplicate: false };
  if (ins.error.code !== "23505") throw new Error(`webhook ledger insert failed: ${ins.error.message}`);

  const existing = await admin
    .from("webhook_events")
    .select("id,status,attempts")
    .eq("provider", e.provider)
    .eq("external_id", e.externalId)
    .single();
  if (existing.error) throw new Error(`webhook ledger read failed: ${existing.error.message}`);
  if (existing.data.status !== "failed") return { id: existing.data.id, duplicate: true };
  await admin
    .from("webhook_events")
    .update({ status: "received", attempts: existing.data.attempts + 1, error: null })
    .eq("id", existing.data.id)
    .eq("status", "failed");
  return { id: existing.data.id, duplicate: false };
}

export async function finishEvent(
  admin: SupabaseClient,
  id: string,
  result: { status: "processed" | "ignored" | "failed" | "needs_review"; error?: string; leadId?: string },
) {
  await admin
    .from("webhook_events")
    .update({ status: result.status, error: result.error ?? null, lead_id: result.leadId ?? null, processed_at: new Date().toISOString() })
    .eq("id", id);
}

export async function touchConnection(admin: SupabaseClient, provider: Provider, error?: string) {
  const now = new Date().toISOString();
  await admin
    .from("integration_connections")
    .update(error ? { last_error: error.slice(0, 500), last_error_at: now } : { last_event_at: now })
    .eq("provider", provider)
    .eq("account_ref", "default");
}

export interface ExternalLead {
  source: "meta" | "whatsapp" | "website" | "google";
  contact_name?: string | null;
  company_name?: string | null;
  phone?: string | null;
  email?: string | null;
  location?: string | null;
  requirement?: string | null;
  source_detail?: string | null;
  campaign_id?: string | null;
  campaign_name?: string | null;
  adset_id?: string | null;
  ad_id?: string | null;
  form_id?: string | null;
  utm?: Partial<Record<"source" | "medium" | "campaign" | "term" | "content", string | null>>;
  external_ref?: string | null;
  captured_at?: string | null;
  consent_marketing?: boolean;
  consent_text?: string | null;
  metadata?: Record<string, unknown>;
}

export function hasContact(l: ExternalLead) {
  return Boolean(l.phone?.trim() || l.email?.trim());
}

/**
 * Insert an attributed lead from a verified integration event. Runs with the
 * service role because there is no signed-in user; the DB still enforces every
 * check constraint and trigger (source immutability, duplicate suggestions,
 * never-qualified-on-insert). Status is always "new": no integration qualifies.
 */
export async function createExternalLead(admin: SupabaseClient, l: ExternalLead): Promise<string> {
  const src = await admin.from("lead_sources").select("default_priority").eq("code", l.source).single();
  if (src.error) throw new Error(`lead source ${l.source} missing: ${src.error.message}`);
  const phoneE164 = normalizePhone(l.phone ?? undefined);
  const email = l.email?.trim().toLowerCase() || null;
  const row = {
    contact_name: l.contact_name?.slice(0, 200) || null,
    company_name: l.company_name?.slice(0, 200) || null,
    phone_raw: l.phone?.trim() || null,
    phone_e164: phoneE164,
    phone_needs_correction: Boolean(l.phone && !phoneE164),
    email: email && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : null,
    location: l.location || null,
    requirement: l.requirement?.slice(0, 4000) || null,
    original_source: l.source,
    source_detail: l.source_detail || null,
    campaign_id: l.campaign_id || null,
    campaign_name: l.campaign_name || null,
    adset_id: l.adset_id || null,
    ad_id: l.ad_id || null,
    form_id: l.form_id || null,
    utm_source: l.utm?.source || null,
    utm_medium: l.utm?.medium || null,
    utm_campaign: l.utm?.campaign || null,
    utm_term: l.utm?.term || null,
    utm_content: l.utm?.content || null,
    external_ref: l.external_ref || null,
    source_metadata: l.metadata ?? {},
    captured_at: l.captured_at || new Date().toISOString(),
    priority: src.data.default_priority,
    status: "new",
    consent_marketing: Boolean(l.consent_marketing),
    consent_captured_at: l.consent_marketing ? new Date().toISOString() : null,
    consent_text: l.consent_text || null,
  };
  const ins = await admin.from("leads").insert(row).select("id").single();
  if (ins.error) throw new Error(`lead insert failed: ${ins.error.message}`);
  return ins.data.id;
}
