import { z } from "zod";

const opt = (s: z.ZodType) => z.preprocess((v) => (v === "" || v == null ? undefined : v), s.optional());
export const partnerSchema = z.object({
  id: z.uuid().optional(),
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9-]{2,19}$/, "3–20 letters, digits or dashes"),
  name: z.string().trim().min(1).max(200),
  organisation: opt(z.string().trim().max(200)),
  email: opt(z.email()),
  phone: opt(z.string().trim().max(30)),
  notes: opt(z.string().trim().max(2000)),
});
export const referralSettingsSchema = z.object({
  points_per_referral: z.coerce.number().int().min(0).max(1_000_000),
  points_per_conversion: z.coerce.number().int().min(0).max(1_000_000),
  release_condition: z.enum(["first_payment_received", "first_invoice_paid"]),
});
export const attributeSchema = z.object({ lead_id: z.uuid(), code: z.string().trim().min(3).max(20) });
export const voidReferralSchema = z.object({ id: z.uuid(), reason: z.string().trim().min(5).max(500) });
export const redeemSchema = z.object({ partner_id: z.uuid(), points: z.coerce.number().int().min(1), note: z.string().trim().min(3).max(500) });
