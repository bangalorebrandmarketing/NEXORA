"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as c from "@/server/clients/clients";
import {
  agreementBodySchema, agreementCreateSchema, clientProfileSchema, contactSchema, itemAnswerSchema, itemReviewSchema,
  signatureRecordSchema, signatureRequestSchema, templateSchema,
} from "@/server/clients/schemas";

const id = z.uuid();
const cPath = (cid: string) => revalidatePath(`/clients/${cid}`);
const aPath = (aid: string) => revalidatePath(`/agreements/${aid}`);

export async function convertToClientAction(input: unknown) {
  return runAction(z.object({ quotation_id: id }), input, async (ctx, d) => { const r = await c.convertToClient(ctx, d.quotation_id); revalidatePath("/clients"); return r; });
}
export async function updateClientAction(input: unknown) {
  return runAction(clientProfileSchema, input, async (ctx, d) => { await c.updateClientProfile(ctx, d); cPath(d.id); return { id: d.id }; });
}
export async function addContactAction(input: unknown) {
  return runAction(contactSchema, input, async (ctx, d) => { const r = await c.addContact(ctx, d); cPath(d.client_id); return r; });
}
export async function generateChecklistAction(input: unknown) {
  return runAction(z.object({ client_id: id }), input, async (ctx, d) => { const r = await c.generateChecklist(ctx, d.client_id); cPath(d.client_id); return r; });
}
export async function answerItemAction(input: unknown) {
  return runAction(z.intersection(itemAnswerSchema, z.object({ path: z.string().max(200).optional() })), input, async (ctx, d) => {
    await c.answerItem(ctx, d); revalidatePath(d.path ?? "/portal"); return { id: d.id };
  });
}
export async function reviewItemAction(input: unknown) {
  return runAction(z.intersection(itemReviewSchema, z.object({ client_id: id })), input, async (ctx, d) => { await c.reviewItem(ctx, d); cPath(d.client_id); return { id: d.id }; });
}
export async function completeChecklistAction(input: unknown) {
  return runAction(z.object({ id, client_id: id }), input, async (ctx, d) => { await c.completeChecklist(ctx, d.id); cPath(d.client_id); return { id: d.id }; });
}
export async function createTemplateAction(input: unknown) {
  return runAction(templateSchema, input, async (ctx, d) => { const r = await c.createTemplate(ctx, d); revalidatePath("/settings/templates"); return r; });
}
export async function setTemplateStatusAction(input: unknown) {
  return runAction(z.object({ id, status: z.enum(["active", "retired"]) }), input, async (ctx, d) => { await c.setTemplateStatus(ctx, d.id, d.status); revalidatePath("/settings/templates"); return { id: d.id }; });
}
export async function createAgreementAction(input: unknown) {
  return runAction(agreementCreateSchema, input, async (ctx, d) => { const r = await c.createAgreement(ctx, d); cPath(d.client_id); return r; });
}
export async function saveAgreementBodyAction(input: unknown) {
  return runAction(agreementBodySchema, input, async (ctx, d) => { await c.saveAgreementBody(ctx, d); aPath(d.id); return { id: d.id }; });
}
export async function approveAgreementAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, d) => { const r = await c.approveAgreement(ctx, d.id); aPath(d.id); return r; });
}
export async function voidAgreementAction(input: unknown) {
  return runAction(z.object({ id, reason: z.string().trim().min(3, "Give a reason.").max(1000) }), input, async (ctx, d) => { await c.voidAgreement(ctx, d.id, d.reason); aPath(d.id); return { id: d.id }; });
}
export async function requestSignatureAction(input: unknown) {
  return runAction(signatureRequestSchema, input, async (ctx, d) => { const r = await c.requestSignature(ctx, d); aPath(d.agreement_id); return r; });
}
export async function recordSignatureAction(input: unknown) {
  return runAction(signatureRecordSchema, input, async (ctx, d) => { await c.recordSignature(ctx, d); aPath(d.agreement_id); return { id: d.request_id }; });
}
