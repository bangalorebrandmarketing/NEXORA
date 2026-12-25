"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import { createSupabaseAdminClient } from "@/lib/supabase/admin";
import { serverEnv } from "@/lib/server-env";
import { retryEvent, runTestEvent, testConnection } from "@/server/integrations/manage";
import { require, unwrap } from "@/server/context";

const admin = () => (serverEnv().SUPABASE_SERVICE_ROLE_KEY ? createSupabaseAdminClient() : null);
const provider = z.enum(["meta_lead_ads", "whatsapp", "website_form", "google_ads"]);

export async function testConnectionAction(input: unknown) {
  return runAction(z.object({ provider }), input, async (ctx, d) => {
    const r = await testConnection(ctx, admin(), d.provider);
    revalidatePath("/settings/integrations");
    return r;
  });
}
export async function testEventAction(input: unknown) {
  return runAction(z.object({ provider }), input, async (ctx, d) => {
    const r = await runTestEvent(ctx, admin(), d.provider);
    revalidatePath("/settings/integrations");
    return r;
  });
}
export async function retryEventAction(input: unknown) {
  return runAction(z.object({ id: z.uuid() }), input, async (ctx, d) => {
    const r = await retryEvent(ctx, admin(), d.id);
    revalidatePath("/settings/integrations");
    return r;
  });
}
export async function toggleConnectionAction(input: unknown) {
  return runAction(z.object({ id: z.uuid(), enabled: z.boolean() }), input, async (ctx, d) => {
    require(ctx, "integrations.manage");
    unwrap(await ctx.supabase.from("integration_connections").update({ enabled: d.enabled }).eq("id", d.id).select("id"));
    revalidatePath("/settings/integrations");
    return true;
  });
}
