"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as e from "@/server/engagements/engagements";
import { amendmentSchema, clientDecisionSchema, commitmentSchema, delaySchema, deliverableSchema, engagementCreateSchema } from "@/server/engagements/schemas";

const id = z.uuid();
const ePath = (eid: string) => revalidatePath(`/engagements/${eid}`);
const withEng = <T extends z.ZodType>(s: T) => z.intersection(s, z.object({ engagement_id: id }));

export async function createEngagementAction(input: unknown) {
  return runAction(engagementCreateSchema, input, async (ctx, d) => { const r = await e.createEngagement(ctx, d); revalidatePath("/engagements"); revalidatePath(`/clients/${d.client_id}`); return r; });
}
export async function reviewStateAction(input: unknown) {
  return runAction(z.object({ id, status: z.enum(["draft", "commercial_review", "sent"]) }), input, async (ctx, d) => { await e.setReviewState(ctx, d.id, d.status); ePath(d.id); return { id: d.id }; });
}
export async function addCommitmentAction(input: unknown) {
  return runAction(commitmentSchema, input, async (ctx, d) => { const r = await e.addCommitment(ctx, d); ePath(d.engagement_id); return r; });
}
export async function removeCommitmentAction(input: unknown) {
  return runAction(z.object({ id, engagement_id: id }), input, async (ctx, d) => { await e.removeCommitment(ctx, d.id); ePath(d.engagement_id); return { id: d.id }; });
}
export async function markSignedAction(input: unknown) {
  return runAction(z.object({ id, agreement_id: id }), input, async (ctx, d) => { await e.markSigned(ctx, d.id, d.agreement_id); ePath(d.id); return { id: d.id }; });
}
export async function confirmPaymentAction(input: unknown) {
  return runAction(z.object({ id, evidence: z.string().trim().min(5, "Record how the condition was met (payment reference, date).").max(1000) }), input,
    async (ctx, d) => { await e.confirmPayment(ctx, d.id, d.evidence); ePath(d.id); return { id: d.id }; });
}
export async function activateAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, d) => { const r = await e.activate(ctx, d.id); ePath(d.id); return r; });
}
export async function addDeliverableAction(input: unknown) {
  return runAction(deliverableSchema, input, async (ctx, d) => { const r = await e.addDeliverable(ctx, d); ePath(d.engagement_id); return r; });
}
export async function moveDeliverableAction(input: unknown) {
  return runAction(z.object({ id, engagement_id: id, to: z.enum(["production", "internal_qa", "submitted", "awaiting_client", "publishing", "delivered", "closed"]) }), input,
    async (ctx, d) => { await e.moveDeliverable(ctx, d.id, d.to); ePath(d.engagement_id); return { id: d.id }; });
}
export async function clientDecisionAction(input: unknown) {
  return runAction(withEng(clientDecisionSchema), input, async (ctx, d) => { await e.clientDecide(ctx, d); ePath(d.engagement_id); return { id: d.id }; });
}
export async function portalDecisionAction(input: unknown) {
  return runAction(clientDecisionSchema, input, async (ctx, d) => { await e.clientDecide(ctx, d); revalidatePath("/portal"); return { id: d.id }; });
}
export async function recordDelayAction(input: unknown) {
  return runAction(delaySchema, input, async (ctx, d) => { const r = await e.recordDelay(ctx, d); ePath(d.engagement_id); return r; });
}
export async function decideDelayAction(input: unknown) {
  return runAction(z.object({ id, engagement_id: id, accept: z.boolean() }), input, async (ctx, d) => { await e.decideDelay(ctx, d.id, d.accept); ePath(d.engagement_id); return { id: d.id }; });
}
export async function amendAction(input: unknown) {
  return runAction(amendmentSchema, input, async (ctx, d) => { const r = await e.amend(ctx, d); ePath(d.engagement_id); return r; });
}
export async function closePeriodAction(input: unknown) {
  return runAction(z.object({ id, engagement_id: id }), input, async (ctx, d) => { const r = await e.closePeriod(ctx, d.id); ePath(d.engagement_id); return r; });
}
export async function resolveUnusedAction(input: unknown) {
  return runAction(z.object({ id, engagement_id: id, action: z.enum(["expire", "carry_forward"]) }), input,
    async (ctx, d) => { await e.resolveUnused(ctx, d.id, d.action); ePath(d.engagement_id); return { id: d.id }; });
}
