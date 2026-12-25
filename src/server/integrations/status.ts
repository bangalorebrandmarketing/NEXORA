import "server-only";
import { serverEnv, type ServerEnv } from "@/lib/server-env";

export type ProviderKey = "meta_lead_ads" | "whatsapp" | "website_form" | "google_ads";
export type HealthState = "awaiting_credentials" | "configured_unverified" | "verified" | "error" | "disabled" | "not_built";

/** Credentials each provider needs, by env var NAME. Values are never sent to the browser. */
export const REQUIREMENTS: Record<ProviderKey, { required: (keyof ServerEnv)[]; optional?: (keyof ServerEnv)[]; webhookPath?: string; note: string }> = {
  meta_lead_ads: {
    required: ["META_APP_ID", "META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "META_ACCESS_TOKEN", "META_PAGE_ID"],
    webhookPath: "/api/webhooks/meta",
    note: "Subscribe the Page to the leadgen field. The token needs leads_retrieval and Page access; app review may be required.",
  },
  whatsapp: {
    required: ["META_APP_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "META_ACCESS_TOKEN", "WHATSAPP_BUSINESS_ACCOUNT_ID", "WHATSAPP_PHONE_NUMBER_ID"],
    webhookPath: "/api/webhooks/whatsapp",
    note: "Official Cloud API only. Subscribe the app to the messages field. Outbound replies arrive with the approval gate (Phase 8).",
  },
  website_form: {
    required: ["SUPABASE_SERVICE_ROLE_KEY"],
    optional: ["WEBSITE_ALLOWED_ORIGINS"],
    webhookPath: "/api/public/website-lead",
    note: "Post JSON from the website server, or from the browser when its origin is listed in WEBSITE_ALLOWED_ORIGINS.",
  },
  google_ads: {
    required: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI", "GOOGLE_ADS_DEVELOPER_TOKEN", "GOOGLE_ADS_CUSTOMER_ID"],
    note: "Direct lead-form sync is not built: no verified API contract yet. Google leads arrive through the website form (gclid) or CSV import with source Google.",
  },
};

export function missingCredentials(provider: ProviderKey, env: ServerEnv = serverEnv()) {
  return REQUIREMENTS[provider].required.filter((k) => !env[k]);
}

export function healthState(
  provider: ProviderKey,
  conn: { enabled: boolean; last_verified_at: string | null; last_error_at: string | null; last_event_at: string | null },
  env: ServerEnv = serverEnv(),
): HealthState {
  if (!conn.enabled) return "disabled";
  if (provider === "google_ads") return missingCredentials(provider, env).length ? "awaiting_credentials" : "not_built";
  if (missingCredentials(provider, env).length) return "awaiting_credentials";
  const lastGood = Math.max(Date.parse(conn.last_verified_at ?? "") || 0, Date.parse(conn.last_event_at ?? "") || 0);
  if (conn.last_error_at && Date.parse(conn.last_error_at) > lastGood) return "error";
  // Website form needs no third-party verification once the server key is set.
  if (provider === "website_form") return "verified";
  return conn.last_verified_at ? "verified" : "configured_unverified";
}
