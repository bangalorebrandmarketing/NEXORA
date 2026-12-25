import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { metaVerificationResponse, verifyMetaSignature } from "@/server/integrations/signature";
import { graphLeadFetcher, processMetaWebhook } from "@/server/integrations/meta";

export const dynamic = "force-dynamic";

// Meta's subscription handshake.
export async function GET(req: NextRequest) {
  const challenge = metaVerificationResponse(req.nextUrl.searchParams, serverEnv().META_WEBHOOK_VERIFY_TOKEN);
  return challenge ? new NextResponse(challenge, { status: 200 }) : new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const env = serverEnv();
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse("Payload too large", { status: 413 });
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), env.META_APP_SECRET)) {
    return new NextResponse("Invalid signature", { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }
  const fetchLead = env.META_ACCESS_TOKEN
    ? graphLeadFetcher({ accessToken: env.META_ACCESS_TOKEN, version: env.META_GRAPH_VERSION })
    : null;
  const result = await processMetaWebhook(createSupabaseAdminClient(), body, { fetchLead, signatureValid: true });
  // A non-2xx makes Meta retry; the ledger makes the retry safe.
  return NextResponse.json({ ok: result.failed === 0, ...result, created: result.created.length }, { status: result.failed ? 500 : 200 });
}
