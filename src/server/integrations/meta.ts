import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { claimEvent, createExternalLead, finishEvent, hasContact, touchConnection, type ExternalLead } from "./ingest";

// Lead Ads webhook body, per Meta's "Webhooks for Leads" reference:
// { object: "page", entry: [{ id, time, changes: [{ field: "leadgen", value: { leadgen_id, page_id, form_id, adgroup_id, ad_id, created_time } }] }] }
const idish = z.union([z.string(), z.number()]).transform(String);
const leadgenValue = z.object({
  leadgen_id: idish,
  page_id: idish.optional(),
  form_id: idish.optional(),
  adgroup_id: idish.optional(),
  ad_id: idish.optional(),
  created_time: z.number().optional(),
});
export const metaWebhookSchema = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      id: idish.optional(),
      time: z.number().optional(),
      changes: z.array(z.object({ field: z.string(), value: z.unknown() })).default([]),
    }),
  ),
});
export type LeadgenNotice = z.infer<typeof leadgenValue>;

/** Lead details returned by GET /{leadgen_id}: field_data is [{ name, values[] }]. */
export interface MetaLeadDetails {
  id: string;
  created_time?: string;
  ad_id?: string;
  ad_name?: string;
  adset_id?: string;
  adset_name?: string;
  campaign_id?: string;
  campaign_name?: string;
  form_id?: string;
  is_organic?: boolean;
  platform?: string;
  field_data?: { name: string; values?: string[] }[];
}

export type FetchLead = (leadgenId: string) => Promise<MetaLeadDetails>;

export function extractLeadgenNotices(body: unknown): LeadgenNotice[] {
  const parsed = metaWebhookSchema.safeParse(body);
  if (!parsed.success || parsed.data.object !== "page") return [];
  const out: LeadgenNotice[] = [];
  for (const entry of parsed.data.entry) {
    for (const change of entry.changes) {
      if (change.field !== "leadgen") continue;
      const v = leadgenValue.safeParse(change.value);
      if (v.success) out.push(v.data);
    }
  }
  return out;
}

const KNOWN = new Set(["full_name", "first_name", "last_name", "email", "phone_number", "company_name", "city", "state", "country", "job_title"]);

/** Map Meta's standard lead-form fields; custom questions are kept as answers, never guessed into columns. */
export function mapMetaLead(details: MetaLeadDetails, notice: LeadgenNotice): ExternalLead {
  const f: Record<string, string> = {};
  const answers: Record<string, string> = {};
  for (const item of details.field_data ?? []) {
    const value = (item.values ?? []).join(", ").trim();
    if (!value) continue;
    if (KNOWN.has(item.name)) f[item.name] = value;
    else answers[item.name] = value;
  }
  const name = f.full_name || [f.first_name, f.last_name].filter(Boolean).join(" ") || null;
  const location = [f.city, f.state, f.country].filter(Boolean).join(", ") || null;
  return {
    source: "meta",
    contact_name: name,
    company_name: f.company_name ?? null,
    phone: f.phone_number ?? null,
    email: f.email ?? null,
    location,
    source_detail: details.campaign_name ? `Lead Ads: ${details.campaign_name}` : "Lead Ads",
    campaign_id: details.campaign_id ?? null,
    campaign_name: details.campaign_name ?? null,
    adset_id: details.adset_id ?? notice.adgroup_id ?? null,
    ad_id: details.ad_id ?? notice.ad_id ?? null,
    form_id: details.form_id ?? notice.form_id ?? null,
    external_ref: `meta:${notice.leadgen_id}`,
    captured_at: details.created_time
      ? new Date(details.created_time).toISOString()
      : notice.created_time
        ? new Date(notice.created_time * 1000).toISOString()
        : null,
    metadata: {
      provider: "meta_lead_ads",
      page_id: notice.page_id ?? null,
      ad_name: details.ad_name ?? null,
      adset_name: details.adset_name ?? null,
      is_organic: details.is_organic ?? null,
      platform: details.platform ?? null,
      job_title: f.job_title ?? null,
      answers,
    },
  };
}

/** Server-side Graph API read of one lead. The token never leaves the server. */
export function graphLeadFetcher(opts: { accessToken: string; version: string; fetchImpl?: typeof fetch }): FetchLead {
  const doFetch = opts.fetchImpl ?? fetch;
  return async (leadgenId) => {
    if (!/^\d+$/.test(leadgenId)) throw new Error("invalid leadgen id");
    const url = new URL(`https://graph.facebook.com/${opts.version}/${leadgenId}`);
    url.searchParams.set(
      "fields",
      "id,created_time,ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name,form_id,is_organic,platform,field_data",
    );
    const res = await doFetch(url, {
      headers: { Authorization: `Bearer ${opts.accessToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as MetaLeadDetails & { error?: { message?: string; code?: number } };
    if (!res.ok || body.error) throw new Error(`Graph API ${res.status}: ${body.error?.message ?? "lead read failed"}`);
    return body;
  };
}

export interface ProcessResult {
  created: string[];
  duplicates: number;
  needsReview: number;
  failed: number;
}

/**
 * Process a verified Lead Ads webhook body. One leadgen id creates at most one
 * lead (ledger unique on provider + id). Missing credentials or a Graph error
 * leave the event "failed" so Meta's retry, or a manual retry, can finish it.
 */
export async function processMetaWebhook(
  admin: SupabaseClient,
  body: unknown,
  opts: { fetchLead: FetchLead | null; signatureValid: boolean },
): Promise<ProcessResult> {
  const result: ProcessResult = { created: [], duplicates: 0, needsReview: 0, failed: 0 };
  for (const notice of extractLeadgenNotices(body)) {
    const claim = await claimEvent(admin, {
      provider: "meta_lead_ads",
      externalId: notice.leadgen_id,
      eventType: "leadgen",
      signatureValid: opts.signatureValid,
      payload: notice,
    });
    if (claim.duplicate) {
      result.duplicates++;
      continue;
    }
    if (!opts.fetchLead) {
      await finishEvent(admin, claim.id, { status: "failed", error: "Awaiting credentials: META_ACCESS_TOKEN is not set" });
      await touchConnection(admin, "meta_lead_ads", "Lead received but META_ACCESS_TOKEN is not set");
      result.failed++;
      continue;
    }
    try {
      const details = await opts.fetchLead(notice.leadgen_id);
      const lead = mapMetaLead(details, notice);
      if (!hasContact(lead)) {
        await finishEvent(admin, claim.id, { status: "needs_review", error: "Lead has no phone or email" });
        result.needsReview++;
        continue;
      }
      const leadId = await createExternalLead(admin, lead);
      await finishEvent(admin, claim.id, { status: "processed", leadId });
      await touchConnection(admin, "meta_lead_ads");
      result.created.push(leadId);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      await finishEvent(admin, claim.id, { status: "failed", error: message.slice(0, 500) });
      await touchConnection(admin, "meta_lead_ads", message);
      result.failed++;
    }
  }
  return result;
}
