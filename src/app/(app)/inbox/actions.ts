"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import {
  assignConversation, classifyContact, CLASSIFICATIONS, createLeadFromContact, createLeadFromContactSchema,
  linkContactToLead, markRead, setOptOut,
} from "@/server/integrations/inbox";

const refresh = (id?: string) => { revalidatePath("/inbox"); if (id) revalidatePath(`/inbox/${id}`); };

export async function markReadAction(input: unknown) {
  return runAction(z.object({ id: z.uuid() }), input, async (ctx, d) => { await markRead(ctx, d.id); refresh(d.id); return true; });
}
export async function assignAction(input: unknown) {
  return runAction(z.object({ id: z.uuid(), userId: z.uuid().nullable() }), input, async (ctx, d) => { await assignConversation(ctx, d.id, d.userId); refresh(d.id); return true; });
}
export async function classifyAction(input: unknown) {
  return runAction(z.object({ conversationId: z.uuid(), contactId: z.uuid(), classification: z.enum(CLASSIFICATIONS) }), input, async (ctx, d) => {
    await classifyContact(ctx, d.contactId, d.classification); refresh(d.conversationId); return true;
  });
}
export async function optOutAction(input: unknown) {
  return runAction(z.object({ conversationId: z.uuid(), contactId: z.uuid(), optedOut: z.boolean() }), input, async (ctx, d) => {
    await setOptOut(ctx, d.contactId, d.optedOut); refresh(d.conversationId); return true;
  });
}
export async function linkLeadAction(input: unknown) {
  return runAction(z.object({ conversationId: z.uuid(), contactId: z.uuid(), leadId: z.uuid() }), input, async (ctx, d) => {
    await linkContactToLead(ctx, d.contactId, d.leadId); refresh(d.conversationId); return true;
  });
}
export async function createLeadAction(input: unknown) {
  return runAction(createLeadFromContactSchema.extend({ conversationId: z.uuid() }), input, async (ctx, d) => {
    const lead = await createLeadFromContact(ctx, d); refresh(d.conversationId); return lead;
  });
}
