"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as crm from "@/server/crm/leads";
import { callLogSchema, followupCreateSchema, leadInputSchema, leadUpdateSchema, qualificationSchema, LEAD_STATUSES } from "@/server/crm/schemas";

const idSchema = z.uuid();

export async function createLeadAction(input: unknown) {
  return runAction(leadInputSchema, input, async (ctx, data) => {
    const r = await crm.createLead(ctx, data);
    revalidatePath("/leads");
    return r;
  });
}
export async function updateLeadAction(input: unknown) {
  return runAction(leadUpdateSchema, input, async (ctx, data) => {
    const r = await crm.updateLead(ctx, data);
    revalidatePath(`/leads/${data.id}`);
    return r;
  });
}
export async function logCallAction(input: unknown) {
  return runAction(callLogSchema, input, async (ctx, data) => {
    const r = await crm.logCall(ctx, data);
    revalidatePath(`/leads/${data.lead_id}`);
    return r;
  });
}
export async function createFollowupAction(input: unknown) {
  return runAction(followupCreateSchema, input, async (ctx, data) => {
    const r = await crm.createFollowup(ctx, data);
    revalidatePath(`/leads/${data.lead_id}`);
    return r;
  });
}
export async function completeFollowupAction(input: unknown) {
  return runAction(z.object({ id: idSchema, outcome_note: z.string().max(1000).optional(), path: z.string().optional() }), input, async (ctx, d) => {
    await crm.completeFollowup(ctx, d.id, d.outcome_note);
    if (d.path) revalidatePath(d.path);
    return { id: d.id };
  });
}
export async function rescheduleFollowupAction(input: unknown) {
  return runAction(z.object({ id: idSchema, due_at: z.coerce.date(), note: z.string().max(1000).optional(), path: z.string().optional() }), input, async (ctx, d) => {
    const r = await crm.rescheduleFollowup(ctx, d.id, d.due_at, d.note);
    if (d.path) revalidatePath(d.path);
    return r;
  });
}
export async function setStatusAction(input: unknown) {
  return runAction(z.object({ id: idSchema, status: z.enum(LEAD_STATUSES), reason: z.string().max(1000).optional() }), input, async (ctx, d) => {
    await crm.setLeadStatus(ctx, d.id, d.status, d.reason);
    revalidatePath(`/leads/${d.id}`);
    return { id: d.id };
  });
}
export async function assignLeadAction(input: unknown) {
  return runAction(z.object({ id: idSchema, owner_id: z.uuid().nullable() }), input, async (ctx, d) => {
    await crm.assignLead(ctx, d.id, d.owner_id);
    revalidatePath(`/leads/${d.id}`);
    return { id: d.id };
  });
}
export async function addNoteAction(input: unknown) {
  return runAction(z.object({ id: idSchema, body: z.string().min(1).max(4000) }), input, async (ctx, d) => {
    await crm.addLeadNote(ctx, d.id, d.body);
    revalidatePath(`/leads/${d.id}`);
    return { id: d.id };
  });
}
export async function qualifyAction(input: unknown) {
  return runAction(qualificationSchema, input, async (ctx, d) => {
    await crm.submitQualification(ctx, d);
    revalidatePath(`/leads/${d.lead_id}`);
    return { id: d.lead_id };
  });
}
export async function reopenAction(input: unknown) {
  return runAction(z.object({ id: idSchema, reason: z.string().min(1).max(1000) }), input, async (ctx, d) => {
    await crm.reopenLead(ctx, d.id, d.reason);
    revalidatePath(`/leads/${d.id}`);
    return { id: d.id };
  });
}
export async function mergeAction(input: unknown) {
  return runAction(z.object({ survivor_id: idSchema, merged_id: idSchema, reason: z.string().max(500).optional() }), input, async (ctx, d) => {
    await crm.mergeLeads(ctx, d.survivor_id, d.merged_id, d.reason);
    revalidatePath("/leads/duplicates");
    return { id: d.survivor_id };
  });
}
export async function dismissDuplicateAction(input: unknown) {
  return runAction(z.object({ id: idSchema }), input, async (ctx, d) => {
    await crm.dismissDuplicate(ctx, d.id);
    revalidatePath("/leads/duplicates");
    return { id: d.id };
  });
}
