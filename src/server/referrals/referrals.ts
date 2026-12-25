import "server-only";
import type { z } from "zod";
import { can, require, requireStaff, unwrap, type Ctx } from "@/server/context";
import type { attributeSchema, partnerSchema, redeemSchema, referralSettingsSchema, voidReferralSchema } from "./schemas";

export interface PartnerRow { id: string; code: string; name: string; organisation: string | null; email: string | null; phone: string | null; active: boolean; balance: number; referred: number; released: number }

export async function referralOverview(ctx: Ctx) {
  requireStaff(ctx);
  require(ctx, "referrals.manage");
  const [partners, points, refs, settings] = await Promise.all([
    ctx.supabase.from("referral_partners").select("id,code,name,organisation,email,phone,active").order("name"),
    ctx.supabase.from("referral_points").select("partner_id,points,kind,note,created_at").order("created_at", { ascending: false }).limit(2000),
    ctx.supabase.from("referrals").select("id,partner_id,lead_id,status,attributed_at,released_at,release_evidence,void_reason, leads(id,contact_name,company_name,status,client_id), referral_partners(code,name)")
      .order("attributed_at", { ascending: false }).limit(500),
    ctx.supabase.from("referral_settings").select("points_per_referral,points_per_conversion,release_condition").single(),
  ]);
  const pts = unwrap(points) as { partner_id: string; points: number; kind: string; note: string | null; created_at: string }[];
  const referrals = unwrap(refs) as unknown as {
    id: string; partner_id: string; lead_id: string; status: string; attributed_at: string; released_at: string | null; release_evidence: string | null; void_reason: string | null;
    leads: { id: string; contact_name: string | null; company_name: string | null; status: string; client_id: string | null } | null;
    referral_partners: { code: string; name: string } | null;
  }[];
  const rows = (unwrap(partners) as Omit<PartnerRow, "balance" | "referred" | "released">[]).map((p) => ({
    ...p,
    balance: pts.filter((x) => x.partner_id === p.id).reduce((a, x) => a + x.points, 0),
    referred: referrals.filter((r) => r.partner_id === p.id && r.status !== "void").length,
    released: referrals.filter((r) => r.partner_id === p.id && r.status === "reward_released").length,
  }));
  return { partners: rows, referrals, ledger: pts.slice(0, 50), settings: unwrap(settings) as z.infer<typeof referralSettingsSchema> };
}

export async function savePartner(ctx: Ctx, d: z.infer<typeof partnerSchema>) {
  require(ctx, "referrals.manage");
  const row = { code: d.code, name: d.name, organisation: d.organisation ?? null, email: d.email ?? null, phone: d.phone ?? null, notes: d.notes ?? null };
  if (d.id) return unwrap(await ctx.supabase.from("referral_partners").update(row).eq("id", d.id).select("id").single()) as { id: string };
  return unwrap(await ctx.supabase.from("referral_partners").insert(row).select("id").single()) as { id: string };
}
export async function setPartnerActive(ctx: Ctx, id: string, active: boolean) {
  require(ctx, "referrals.manage");
  unwrap(await ctx.supabase.from("referral_partners").update({ active }).eq("id", id).select("id").single());
}
export async function saveReferralSettings(ctx: Ctx, d: z.infer<typeof referralSettingsSchema>) {
  require(ctx, "referrals.manage");
  unwrap(await ctx.supabase.from("referral_settings").update({ ...d, updated_by: ctx.user.id, updated_at: new Date().toISOString() }).eq("id", true).select("id").single());
}
export async function attributeReferral(ctx: Ctx, d: z.infer<typeof attributeSchema>) {
  require(ctx, "referrals.manage");
  return unwrap(await ctx.supabase.rpc("attribute_referral", { p_lead: d.lead_id, p_code: d.code })) as string;
}
export async function releaseReward(ctx: Ctx, id: string) {
  require(ctx, "referrals.manage");
  return unwrap(await ctx.supabase.rpc("release_referral_reward", { p_referral: id })) as number;
}
export async function voidReferral(ctx: Ctx, d: z.infer<typeof voidReferralSchema>) {
  require(ctx, "referrals.manage");
  unwrap(await ctx.supabase.rpc("void_referral", { p_referral: d.id, p_reason: d.reason }));
}
export async function redeemPoints(ctx: Ctx, d: z.infer<typeof redeemSchema>) {
  require(ctx, "referrals.manage");
  unwrap(await ctx.supabase.rpc("redeem_referral_points", { p_partner: d.partner_id, p_points: d.points, p_note: d.note }));
}

/** The lead's attribution (if any), for the lead page. */
export async function leadReferral(ctx: Ctx, leadId: string) {
  requireStaff(ctx);
  if (!can(ctx, "referrals.manage") && !can(ctx, "reports.read")) return null;
  const r = unwrap(await ctx.supabase.from("referrals").select("id,status,attributed_at, referral_partners(code,name)").eq("lead_id", leadId).maybeSingle()) as unknown as
    { id: string; status: string; attributed_at: string; referral_partners: { code: string; name: string } | null } | null;
  return r;
}
