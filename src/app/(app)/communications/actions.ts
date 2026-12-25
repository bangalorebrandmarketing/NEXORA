"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as C from "@/server/comms/comms";
import { attachmentSchema, decisionSchema, emailDraftSchema, templateSchema, whatsappDraftSchema } from "@/server/comms/schemas";

const id = z.uuid();
const d = (i: string) => { revalidatePath(`/communications/${i}`); revalidatePath("/communications"); };

export async function saveEmailDraftAction(input: unknown) {
  return runAction(emailDraftSchema, input, async (ctx, v) => { const r = await C.saveEmailDraft(ctx, v); d(r.id); return r; });
}
export async function draftWhatsAppReplyAction(input: unknown) {
  return runAction(whatsappDraftSchema, input, async (ctx, v) => { const r = await C.draftWhatsAppReply(ctx, v); revalidatePath(`/inbox/${v.conversation_id}`); d(r.id); return r; });
}
export async function addAttachmentAction(input: unknown) {
  return runAction(attachmentSchema, input, async (ctx, v) => { await C.addAttachment(ctx, v); d(v.draft_id); return { ok: true }; });
}
export async function removeAttachmentAction(input: unknown) {
  return runAction(z.object({ id, draft_id: id }), input, async (ctx, v) => { await C.removeAttachment(ctx, v.id); d(v.draft_id); return { ok: true }; });
}
export async function submitDraftAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, v) => { await C.submitDraft(ctx, v.id); d(v.id); return { ok: true }; });
}
export async function decideDraftAction(input: unknown) {
  return runAction(decisionSchema, input, async (ctx, v) => { await C.decideDraft(ctx, v); d(v.id); return { ok: true }; });
}
export async function cancelDraftAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, v) => { await C.cancelDraft(ctx, v.id); d(v.id); return { ok: true }; });
}
export async function sendDraftAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, v) => { try { return await C.sendDraft(ctx, v.id); } finally { d(v.id); } });
}
export async function saveTemplateAction(input: unknown) {
  return runAction(z.intersection(templateSchema, z.object({ id: z.union([id, z.literal("")]).optional().transform((x) => x || null) })), input,
    async (ctx, v) => { await C.saveTemplate(ctx, v); revalidatePath("/settings/email-templates"); return { ok: true }; });
}
export async function setTemplateActiveAction(input: unknown) {
  return runAction(z.object({ id, active: z.boolean() }), input, async (ctx, v) => { await C.setTemplateActive(ctx, v.id, v.active); revalidatePath("/settings/email-templates"); return { ok: true }; });
}
export async function markReadAction(input: unknown) {
  return runAction(z.object({ ids: z.union([z.array(id), z.literal("all")]) }), input, async (ctx, v) => { await C.markRead(ctx, v.ids); revalidatePath("/notifications"); return { ok: true }; });
}
export async function runNotificationsAction(input: unknown) {
  return runAction(z.object({}), input, async (ctx) => { const r = await C.runNotificationJob(ctx); revalidatePath("/notifications"); return r; });
}
export async function setPolicyAction(input: unknown) {
  return runAction(z.object({ kind: z.string().min(1).max(40), in_app: z.boolean() }), input, async (ctx, v) => { await C.setPolicy(ctx, v.kind, v.in_app); revalidatePath("/notifications"); return { ok: true }; });
}
