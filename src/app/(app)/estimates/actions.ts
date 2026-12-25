"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as E from "@/server/estimator/estimator";
import {
  addonSchema, copyToQuoteSchema, driverSchema, estimateCreateSchema, estimateMetaSchema, rateServiceSchema, saveLinesSchema, settingsSchema,
} from "@/server/estimator/schemas";

const id = z.uuid();
const estPath = (eid: string) => { revalidatePath(`/estimates/${eid}`); revalidatePath("/estimates"); };

export async function createEstimateAction(input: unknown) {
  return runAction(estimateCreateSchema, input, async (ctx, d) => { const r = await E.createEstimate(ctx, d); revalidatePath("/estimates"); return r; });
}
export async function updateEstimateMetaAction(input: unknown) {
  return runAction(estimateMetaSchema, input, async (ctx, d) => { await E.updateEstimateMeta(ctx, d); estPath(d.id); return { id: d.id }; });
}
export async function saveEstimateLinesAction(input: unknown) {
  return runAction(saveLinesSchema, input, async (ctx, d) => { const e = await E.saveLines(ctx, d); estPath(d.id); return e; });
}
export async function setEstimateStatusAction(input: unknown) {
  return runAction(z.object({ id, status: z.enum(["draft", "shared", "archived"]) }), input, async (ctx, d) => {
    await E.setEstimateStatus(ctx, d.id, d.status); estPath(d.id); return { id: d.id };
  });
}
export async function duplicateEstimateAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, d) => { const r = await E.duplicateEstimate(ctx, d.id); revalidatePath("/estimates"); return r; });
}
export async function copyEstimateToQuotationAction(input: unknown) {
  return runAction(copyToQuoteSchema, input, async (ctx, d) => {
    const r = await E.copyToQuotation(ctx, d.id, d.quotation_id); estPath(d.id); revalidatePath(`/sales/quotes/${d.quotation_id}`); return r;
  });
}

// Rate card (Settings, Estimator)
const ratePath = () => { revalidatePath("/settings/estimator"); revalidatePath("/estimates"); };
export async function saveEstimatorSettingsAction(input: unknown) {
  return runAction(settingsSchema, input, async (ctx, d) => { await E.saveSettings(ctx, d); ratePath(); return {}; });
}
export async function saveRateServiceAction(input: unknown) {
  return runAction(rateServiceSchema, input, async (ctx, d) => { const r = await E.saveRateService(ctx, d); ratePath(); return r; });
}
export async function saveDriverAction(input: unknown) {
  return runAction(driverSchema, input, async (ctx, d) => { const r = await E.saveDriver(ctx, d); ratePath(); return r; });
}
export async function saveAddonAction(input: unknown) {
  return runAction(addonSchema, input, async (ctx, d) => { const r = await E.saveAddon(ctx, d); ratePath(); return r; });
}
