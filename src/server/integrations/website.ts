import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { claimEvent, createExternalLead, finishEvent, touchConnection } from "./ingest";

const optText = (max: number) =>
  z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));

/** The BBM website enquiry form contract. Consent is required to submit. */
export const websiteLeadSchema = z
  .object({
    name: z.string().trim().min(2, "Enter your name.").max(200),
    phone: optText(40),
    email: z.union([z.email("Enter a valid email."), z.literal("")]).optional().transform((v) => v || undefined),
    company: optText(200),
    service: optText(200),
    message: optText(4000),
    consent: z.literal(true, { error: "Please agree so we can contact you." }),
    consent_text: optText(500),
    page_url: optText(500),
    utm_source: optText(200),
    utm_medium: optText(200),
    utm_campaign: optText(200),
    utm_term: optText(200),
    utm_content: optText(200),
    gclid: optText(300),
    fbclid: optText(300),
    submission_id: z.string().trim().min(8).max(100).optional(),
    // Spam traps: a hidden field real visitors leave empty, and the time the
    // form was rendered (ms since epoch) so instant bot posts are refused.
    website: z.string().max(0, "spam").optional(),
    rendered_at: z.coerce.number().optional(),
  })
  .refine((d) => d.phone || d.email, { message: "Enter a phone number or email.", path: ["phone"] });

export type WebsiteLead = z.infer<typeof websiteLeadSchema>;

export function looksLikeSpam(d: WebsiteLead, now = Date.now()): string | null {
  if (d.website) return "honeypot";
  if (d.rendered_at && now - d.rendered_at < 2500) return "too_fast";
  const text = `${d.message ?? ""} ${d.name}`;
  if ((text.match(/https?:\/\//g) ?? []).length > 3) return "links";
  return null;
}

export async function processWebsiteLead(admin: SupabaseClient, d: WebsiteLead, opts: { externalId: string }) {
  const claim = await claimEvent(admin, {
    provider: "website_form",
    externalId: opts.externalId,
    eventType: "enquiry",
    signatureValid: true,
    payload: { ...d, website: undefined },
  });
  if (claim.duplicate) return { duplicate: true as const };
  try {
    const leadId = await createExternalLead(admin, {
      source: d.gclid ? "google" : "website",
      contact_name: d.name,
      company_name: d.company,
      phone: d.phone,
      email: d.email,
      requirement: [d.service && `Service: ${d.service}`, d.message].filter(Boolean).join("\n") || null,
      source_detail: d.gclid ? "Google Ads via website form" : "Website enquiry form",
      utm: { source: d.utm_source, medium: d.utm_medium, campaign: d.utm_campaign, term: d.utm_term, content: d.utm_content },
      external_ref: `web:${opts.externalId}`,
      consent_marketing: d.consent,
      consent_text: d.consent_text ?? "Website enquiry form consent",
      metadata: { provider: "website_form", page_url: d.page_url ?? null, gclid: d.gclid ?? null, fbclid: d.fbclid ?? null },
    });
    await finishEvent(admin, claim.id, { status: "processed", leadId });
    await touchConnection(admin, "website_form");
    return { duplicate: false as const, leadId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await finishEvent(admin, claim.id, { status: "failed", error: message.slice(0, 500) });
    await touchConnection(admin, "website_form", message);
    throw err;
  }
}
