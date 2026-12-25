"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as R from "@/server/referrals/referrals";
import { attributeSchema, partnerSchema, redeemSchema, referralSettingsSchema, voidReferralSchema } from "@/server/referrals/schemas";

const done = () => revalidatePath("/referrals");
export async function savePartnerAction(input: unknown) {
  return runAction(partnerSchema, input, async (ctx, d) => { const r = await R.savePartner(ctx, d); done(); return r; });
}
export async function setPartnerActiveAction(input: unknown) {
  return runAction(z.object({ id: z.uuid(), active: z.boolean() }), input, async (ctx, d) => { await R.setPartnerActive(ctx, d.id, d.active); done(); return { ok: true }; });
}
export async function saveReferralSettingsAction(input: unknown) {
  return runAction(referralSettingsSchema, input, async (ctx, d) => { await R.saveReferralSettings(ctx, d); done(); return { ok: true }; });
}
export async function attributeReferralAction(input: unknown) {
  return runAction(attributeSchema, input, async (ctx, d) => { const r = await R.attributeReferral(ctx, d); revalidatePath(`/leads/${d.lead_id}`); done(); return { id: r }; });
}
export async function releaseRewardAction(input: unknown) {
  return runAction(z.object({ id: z.uuid() }), input, async (ctx, d) => { const p = await R.releaseReward(ctx, d.id); done(); return { points: p }; });
}
export async function voidReferralAction(input: unknown) {
  return runAction(voidReferralSchema, input, async (ctx, d) => { await R.voidReferral(ctx, d); done(); return { ok: true }; });
}
export async function redeemPointsAction(input: unknown) {
  return runAction(redeemSchema, input, async (ctx, d) => { await R.redeemPoints(ctx, d); done(); return { ok: true }; });
}
