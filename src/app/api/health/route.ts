import { NextResponse } from "next/server";
import { isSupabaseConfigured } from "@/lib/env";

// Liveness/readiness for uptime monitoring. Reveals no secrets or versions.
export async function GET() {
  const configured = isSupabaseConfigured();
  let database: "ok" | "unreachable" | "not_configured" = "not_configured";
  if (configured) {
    try {
      const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/`, {
        headers: { apikey: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY! },
        signal: AbortSignal.timeout(3000),
        cache: "no-store",
      });
      database = r.status < 500 ? "ok" : "unreachable";
    } catch {
      database = "unreachable";
    }
  }
  const ok = database === "ok";
  return NextResponse.json({ status: ok ? "ok" : "degraded", database, time: new Date().toISOString() }, { status: ok ? 200 : 503 });
}
