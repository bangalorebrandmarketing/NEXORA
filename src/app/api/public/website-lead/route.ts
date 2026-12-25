import { NextResponse, type NextRequest } from "next/server";
import { createHash } from "node:crypto";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { looksLikeSpam, processWebsiteLead, websiteLeadSchema } from "@/server/integrations/website";
import { zodFieldErrors } from "@/lib/result";

export const dynamic = "force-dynamic";

function corsHeaders(req: NextRequest): Record<string, string> {
  const origin = req.headers.get("origin");
  const allowed = (serverEnv().WEBSITE_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  };
}

export async function OPTIONS(req: NextRequest) {
  const h = corsHeaders(req);
  return new NextResponse(null, { status: Object.keys(h).length ? 204 : 403, headers: h });
}

export async function POST(req: NextRequest) {
  const cors = corsHeaders(req);
  const origin = req.headers.get("origin");
  // Browsers always send Origin on cross-site POSTs; refuse ones not on the list.
  if (origin && !Object.keys(cors).length && origin !== serverEnv().APP_BASE_URL) {
    return NextResponse.json({ ok: false, error: "Origin not allowed" }, { status: 403 });
  }
  if (!(req.headers.get("content-type") ?? "").includes("application/json")) {
    return NextResponse.json({ ok: false, error: "Send JSON" }, { status: 415, headers: cors });
  }
  const raw = await req.text();
  if (raw.length > 20_000) return NextResponse.json({ ok: false, error: "Too large" }, { status: 413, headers: cors });

  const admin = createSupabaseAdminClient();
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || "unknown";
  const limited = await admin.rpc("rate_limit_hit", { p_bucket: `website:ip:${ip}`, p_window_seconds: 600, p_max: 10 });
  if (!limited.error && limited.data === false) {
    return NextResponse.json({ ok: false, error: "Too many submissions. Please try again later." }, { status: 429, headers: cors });
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false, error: "Bad JSON" }, { status: 400, headers: cors });
  }
  const parsed = websiteLeadSchema.safeParse(json);
  if (!parsed.success) {
    const fields = zodFieldErrors(parsed.error);
    if (fields.website) return NextResponse.json({ ok: true }, { headers: cors }); // honeypot: look accepted
    return NextResponse.json({ ok: false, error: "Please check the form.", fields }, { status: 422, headers: cors });
  }
  if (looksLikeSpam(parsed.data)) return NextResponse.json({ ok: true }, { headers: cors });

  const externalId =
    parsed.data.submission_id ??
    createHash("sha256").update(`${parsed.data.email ?? ""}|${parsed.data.phone ?? ""}|${parsed.data.message ?? ""}|${new Date().toISOString().slice(0, 13)}`).digest("hex");
  try {
    await processWebsiteLead(admin, parsed.data, { externalId });
    return NextResponse.json({ ok: true }, { headers: cors });
  } catch {
    return NextResponse.json({ ok: false, error: "We could not save your enquiry. Please call or WhatsApp us." }, { status: 500, headers: cors });
  }
}
