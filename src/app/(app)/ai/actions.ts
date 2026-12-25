"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as AI from "@/server/ai/ai";
import { AI_PURPOSES } from "@/server/ai/tasks";
import { AppError } from "@/lib/result";

const runSchema = z.object({
  purpose: z.enum(AI_PURPOSES),
  entity_id: z.uuid(),
  request: z.preprocess((v) => (v === "" ? undefined : v), z.string().trim().max(500).optional()),
  provider: z.preprocess((v) => (v === "" ? undefined : v), z.enum(["ollama", "claude"]).optional()),
  path: z.string().startsWith("/").max(200),
});
export async function runAiAction(input: unknown) {
  return runAction(runSchema, input, async (ctx, d) => {
    if (d.purpose === "email_draft" && !d.request) throw new AppError("validation", "Say what the email should do.", { request: ["Required"] });
    const r = await AI.runAi(ctx, { purpose: d.purpose, entityId: d.entity_id, request: d.request, provider: d.provider });
    revalidatePath(d.path);
    return r;
  });
}
export async function reviewAiAction(input: unknown) {
  return runAction(z.object({ id: z.uuid(), review: z.enum(["used", "discarded"]), path: z.string().startsWith("/").max(200) }), input, async (ctx, d) => {
    await AI.reviewAi(ctx, d.id, d.review); revalidatePath(d.path); return { ok: true };
  });
}
export async function emailFromSuggestionAction(input: unknown) {
  return runAction(z.object({ id: z.uuid() }), input, async (ctx, d) => { const r = await AI.emailFromSuggestion(ctx, d.id); revalidatePath("/communications"); return r; });
}
const settingsSchema = z.object({
  default_provider: z.enum(["ollama", "claude", "off"]),
  claude_allowed: z.boolean(),
  redact_contacts_for_cloud: z.boolean(),
  claude_monthly_token_budget: z.coerce.number().int().min(0).max(1_000_000_000),
});
export async function saveAiSettingsAction(input: unknown) {
  return runAction(settingsSchema, input, async (ctx, d) => { await AI.saveAiSettings(ctx, d); revalidatePath("/settings/ai"); return { ok: true }; });
}
export async function testOllamaAction(input: unknown) {
  return runAction(z.object({}), input, async (ctx) => AI.testOllama(ctx));
}
