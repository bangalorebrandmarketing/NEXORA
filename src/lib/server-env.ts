import "server-only";
import { z } from "zod";

// Server-only configuration. Importing this file from a client component fails
// the build (server-only), so secrets cannot reach browser bundles.
const schema = z.object({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20).optional(),
  APP_BASE_URL: z.url().default("http://localhost:3000"),
  APP_ENV: z.enum(["development", "staging", "production", "test"]).default("development"),
  ENCRYPTION_KEY: z.string().min(32).optional(),
  // Meta / WhatsApp (one Meta app signs both webhooks)
  META_APP_ID: z.string().min(1).optional(),
  META_APP_SECRET: z.string().min(1).optional(),
  META_WEBHOOK_VERIFY_TOKEN: z.string().min(1).optional(),
  META_ACCESS_TOKEN: z.string().min(1).optional(),
  META_PAGE_ID: z.string().min(1).optional(),
  META_GRAPH_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v27.0"),
  WHATSAPP_BUSINESS_ACCOUNT_ID: z.string().min(1).optional(),
  WHATSAPP_PHONE_NUMBER_ID: z.string().min(1).optional(),
  // Google
  GOOGLE_CLIENT_ID: z.string().min(1).optional(),
  GOOGLE_CLIENT_SECRET: z.string().min(1).optional(),
  GOOGLE_REDIRECT_URI: z.string().min(1).optional(),
  GOOGLE_ADS_DEVELOPER_TOKEN: z.string().min(1).optional(),
  GOOGLE_ADS_CUSTOMER_ID: z.string().min(1).optional(),
  // Gmail sending (OAuth client above + a refresh token for the BBM mailbox; scope gmail.send only)
  GMAIL_REFRESH_TOKEN: z.string().min(1).optional(),
  GMAIL_SENDER: z.string().email().optional(),
  // Scheduled jobs (notifications): callers must send Authorization: Bearer <CRON_SECRET>
  CRON_SECRET: z.string().min(24).optional(),
  // AI gateway: Ollama by default (self-hosted), Claude optional and only when an admin allows cloud AI
  OLLAMA_BASE_URL: z.url().optional(),
  OLLAMA_MODEL: z.string().min(1).optional(),
  OLLAMA_API_KEY: z.string().min(1).optional(), // when Ollama sits behind an authenticating proxy
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  ANTHROPIC_MODEL: z.string().min(1).optional(),
  AI_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(60_000),
  // Optional: incoming-webhook URL that receives a short alert for each server error (see src/instrumentation.ts)
  ERROR_ALERT_WEBHOOK_URL: z.url().optional(),
  // Website form: comma-separated origins allowed to post from a browser
  WEBSITE_ALLOWED_ORIGINS: z.string().optional(),
});

export type ServerEnv = z.infer<typeof schema>;
let cached: ServerEnv | undefined;
export function serverEnv(): ServerEnv {
  cached ??= parseTolerant();
  return cached;
}

// A mistyped optional setting (e.g. a CRON_SECRET that is too short) must not take down sign-in and
// every page: it is treated as unset, so its feature shows "awaiting credentials", and its name is
// logged (never its value). /setup-required lists such settings.
function parseTolerant(): ServerEnv {
  const env: Record<string, string | undefined> = blankToUndefined(process.env);
  for (let i = 0; i < 5; i++) {
    const r = schema.safeParse(env);
    if (r.success) return r.data;
    const bad = [...new Set(r.error.issues.map((x) => String(x.path[0])))];
    console.error(JSON.stringify({ level: "error", msg: "invalid_env_ignored", keys: bad }));
    bad.forEach((k) => delete env[k]);
  }
  return schema.parse(env);
}

/**
 * Names of settings that are set but invalid, with a short reason. Never includes values,
 * so it is safe to show on the setup page.
 */
export function envProblems(): { key: string; reason: string }[] {
  const r = schema.safeParse(blankToUndefined(process.env));
  if (r.success) return [];
  return r.error.issues.map((i) => ({
    key: String(i.path[0] ?? "unknown"),
    reason: i.code === "too_small" ? `too short (needs at least ${"minimum" in i ? String(i.minimum) : "more"} characters)`
      : i.code === "invalid_format" ? "wrong format (for a web address use the full https:// form)"
      : i.code === "invalid_value" ? "not one of the allowed values"
      : "invalid",
  }));
}

/** Tests change env between cases; production never calls this. */
export function resetServerEnvCache() {
  cached = undefined;
}

// `KEY=` in an env file means "not set", not "empty secret".
function blankToUndefined(env: NodeJS.ProcessEnv) {
  return Object.fromEntries(Object.entries(env).map(([k, v]) => [k, v === "" ? undefined : v]));
}
