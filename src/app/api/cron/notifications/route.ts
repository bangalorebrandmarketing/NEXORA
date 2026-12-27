import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { serverEnv } from "@/lib/server-env";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";

export const dynamic = "force-dynamic";

/**
 * Scheduled notification job. Call with Authorization: Bearer <CRON_SECRET> (Vercel Schedules,
 * Supabase pg_cron + pg_net, or any scheduler). Idempotent: dedupe keys mean re-runs add nothing.
 */
async function run(req: Request) {
  const secret = serverEnv().CRON_SECRET;
  if (!secret) return NextResponse.json({ error: "awaiting_credentials", detail: "CRON_SECRET is not set" }, { status: 503 });
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (given.length !== want.length || !timingSafeEqual(given, want)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const { data, error } = await createSupabaseAdminClient().rpc("generate_notifications");
  if (error) {
    console.error(JSON.stringify({ level: "error", msg: "notification job failed", error: error.message }));
    return NextResponse.json({ error: "job_failed" }, { status: 500 });
  }
  // Imports started but never confirmed within a day: cancel them and drop their staged rows (they only use space).
  const admin = createSupabaseAdminClient();
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const stale = await admin.from("lead_import_batches").update({ status: "cancelled" })
    .in("status", ["uploaded", "mapped", "previewed"]).lt("created_at", cutoff).select("id");
  let cancelledImports = 0;
  if (stale.error) console.error(JSON.stringify({ level: "error", msg: "import cleanup failed", error: stale.error.message }));
  else if (stale.data.length) {
    const ids = stale.data.map((b) => b.id);
    const del = await admin.from("lead_import_rows").delete().in("batch_id", ids);
    if (del.error) console.error(JSON.stringify({ level: "error", msg: "import cleanup failed", error: del.error.message }));
    cancelledImports = ids.length;
  }
  return NextResponse.json({ created: data, cancelledImports });
}

export const GET = run;
export const POST = run;
