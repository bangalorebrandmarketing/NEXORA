import { NextResponse, type NextRequest } from "next/server";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { metaVerificationResponse, verifyMetaSignature } from "@/server/integrations/signature";
import { processWhatsAppWebhook } from "@/server/integrations/whatsapp";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const challenge = metaVerificationResponse(req.nextUrl.searchParams, serverEnv().META_WEBHOOK_VERIFY_TOKEN);
  return challenge ? new NextResponse(challenge, { status: 200 }) : new NextResponse("Forbidden", { status: 403 });
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > 1_000_000) return new NextResponse("Payload too large", { status: 413 });
  if (!verifyMetaSignature(raw, req.headers.get("x-hub-signature-256"), serverEnv().META_APP_SECRET)) {
    return new NextResponse("Invalid signature", { status: 401 });
  }
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    return new NextResponse("Bad JSON", { status: 400 });
  }
  try {
    const result = await processWhatsAppWebhook(createSupabaseAdminClient(), body, { signatureValid: true });
    return NextResponse.json({ ok: true, ...result });
  } catch {
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
