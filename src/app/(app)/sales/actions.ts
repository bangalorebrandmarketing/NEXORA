"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as s from "@/server/sales/sales";
import {
  brdContentSchema, discoverySchema, factSchema, itemCostSchema, opportunityCreateSchema, opportunityUpdateSchema,
  orgProfileSchema, quoteItemSchema, quoteUpdateSchema, researchSchema, serviceSchema,
} from "@/server/sales/schemas";

const id = z.uuid();
const withId = z.object({ id });
const reason = z.string().trim().max(2000).optional().transform((v) => v || undefined);
const oppPath = (oppId: string) => revalidatePath(`/sales/${oppId}`);

export async function createOpportunityAction(input: unknown) {
  return runAction(opportunityCreateSchema, input, async (ctx, d) => {
    const r = await s.createOpportunity(ctx, d);
    revalidatePath("/sales");
    revalidatePath(`/leads/${d.lead_id}`);
    return r;
  });
}
export async function updateOpportunityAction(input: unknown) {
  return runAction(opportunityUpdateSchema, input, async (ctx, d) => { await s.updateOpportunity(ctx, d); oppPath(d.id); return { id: d.id }; });
}
export async function saveDiscoveryAction(input: unknown) {
  return runAction(discoverySchema, input, async (ctx, d) => { const r = await s.saveDiscovery(ctx, d); oppPath(d.opportunity_id); return r; });
}
export async function saveResearchAction(input: unknown) {
  return runAction(researchSchema, input, async (ctx, d) => { const r = await s.saveResearch(ctx, d); oppPath(d.opportunity_id); return r; });
}
export async function addFactAction(input: unknown) {
  return runAction(z.intersection(factSchema, z.object({ opportunity_id: id })), input, async (ctx, d) => {
    const r = await s.addFact(ctx, d); oppPath(d.opportunity_id); return r;
  });
}
export async function reviewResearchAction(input: unknown) {
  return runAction(z.object({ id, opportunity_id: id }), input, async (ctx, d) => { await s.markResearchReviewed(ctx, d.id); oppPath(d.opportunity_id); return { id: d.id }; });
}

export async function newBrdAction(input: unknown) {
  return runAction(z.object({ opportunity_id: id, change_summary: reason }), input, async (ctx, d) => {
    const r = await s.newBrdVersion(ctx, d.opportunity_id, d.change_summary); oppPath(d.opportunity_id); return r;
  });
}
export async function saveBrdAction(input: unknown) {
  return runAction(z.object({ id, content: brdContentSchema }), input, async (ctx, d) => {
    await s.saveBrdContent(ctx, d.id, d.content); revalidatePath(`/sales/brd/${d.id}`); return { id: d.id };
  });
}
export async function submitBrdAction(input: unknown) {
  return runAction(withId, input, async (ctx, d) => { await s.submitBrd(ctx, d.id); revalidatePath(`/sales/brd/${d.id}`); return d; });
}
export async function withdrawBrdAction(input: unknown) {
  return runAction(withId, input, async (ctx, d) => { await s.withdrawBrd(ctx, d.id); revalidatePath(`/sales/brd/${d.id}`); return d; });
}
export async function decideBrdAction(input: unknown) {
  return runAction(
    z.object({ id, approve: z.boolean(), reason }).refine((d) => d.approve || d.reason, { message: "Give a reason for rejecting.", path: ["reason"] }),
    input, async (ctx, d) => { await s.decideBrd(ctx, d.id, d.approve, d.reason); revalidatePath(`/sales/brd/${d.id}`); return { id: d.id }; },
  );
}

export async function saveServiceAction(input: unknown) {
  return runAction(serviceSchema, input, async (ctx, d) => { const r = await s.saveService(ctx, d); revalidatePath("/settings/services"); return r; });
}
export async function setRoleRateAction(input: unknown) {
  return runAction(z.object({ role: z.string().trim().min(1).max(60), hourly_cost: z.coerce.number().min(0).max(1_000_000) }), input, async (ctx, d) => {
    await s.setRoleRate(ctx, d.role, d.hourly_cost); revalidatePath("/settings/services"); return { role: d.role };
  });
}
export async function setServiceCostingAction(input: unknown) {
  return runAction(z.object({
    service_id: id,
    floor_unit_price: z.union([z.coerce.number().min(0), z.literal("")]).transform((v) => (v === "" ? null : v)),
    direct_cost_per_unit: z.coerce.number().min(0),
  }), input, async (ctx, d) => { await s.setServiceCosting(ctx, d.service_id, d.floor_unit_price, d.direct_cost_per_unit); revalidatePath("/settings/services"); return { id: d.service_id }; });
}

export async function createQuotationAction(input: unknown) {
  return runAction(z.object({ opportunity_id: id }), input, async (ctx, d) => { const r = await s.createQuotation(ctx, d.opportunity_id); oppPath(d.opportunity_id); return r; });
}
const qPath = (qid: string) => revalidatePath(`/sales/quotes/${qid}`);
export async function updateQuotationAction(input: unknown) {
  return runAction(quoteUpdateSchema, input, async (ctx, d) => { await s.updateQuotation(ctx, d); qPath(d.id); return { id: d.id }; });
}
export async function addQuoteItemAction(input: unknown) {
  return runAction(quoteItemSchema, input, async (ctx, d) => { const r = await s.addQuoteItem(ctx, d); qPath(d.quotation_id); return r; });
}
export async function removeQuoteItemAction(input: unknown) {
  return runAction(z.object({ id, quotation_id: id }), input, async (ctx, d) => { await s.removeQuoteItem(ctx, d.id); qPath(d.quotation_id); return { id: d.id }; });
}
export async function updateItemCostAction(input: unknown) {
  return runAction(z.intersection(itemCostSchema, z.object({ quotation_id: id })), input, async (ctx, d) => {
    const { quotation_id, ...rest } = d; await s.updateItemCost(ctx, rest); qPath(quotation_id); return { id: d.item_id };
  });
}
export async function submitQuotationAction(input: unknown) {
  return runAction(withId, input, async (ctx, d) => { await s.submitQuotation(ctx, d.id); qPath(d.id); return d; });
}
export async function withdrawQuotationAction(input: unknown) {
  return runAction(withId, input, async (ctx, d) => { await s.withdrawQuotation(ctx, d.id); qPath(d.id); return d; });
}
export async function decideQuotationAction(input: unknown) {
  return runAction(
    z.object({ id, approve: z.boolean(), reason }).refine((d) => d.approve || d.reason, { message: "Give a reason for rejecting.", path: ["reason"] }),
    input, async (ctx, d) => { const r = await s.decideQuotation(ctx, d.id, d.approve, d.reason); qPath(d.id); return r; },
  );
}
export async function markQuotationSentAction(input: unknown) {
  return runAction(withId, input, async (ctx, d) => { await s.markQuotationSent(ctx, d.id); qPath(d.id); return d; });
}
export async function declineQuotationAction(input: unknown) {
  return runAction(withId, input, async (ctx, d) => { await s.declineQuotation(ctx, d.id); qPath(d.id); return d; });
}
export async function acceptQuotationAction(input: unknown) {
  return runAction(z.object({ id, evidence: z.string().trim().min(5, "Describe how the client accepted (e.g. email of 3 Jan from ...).").max(2000) }), input, async (ctx, d) => {
    await s.acceptQuotation(ctx, d.id, d.evidence); qPath(d.id); return { id: d.id };
  });
}
export async function newQuotationVersionAction(input: unknown) {
  return runAction(withId, input, async (ctx, d) => s.newQuotationVersion(ctx, d.id));
}
export async function saveOrgProfileAction(input: unknown) {
  return runAction(orgProfileSchema, input, async (ctx, d) => { await s.saveOrgProfile(ctx, d); revalidatePath("/settings/organisation"); return { ok: true }; });
}
