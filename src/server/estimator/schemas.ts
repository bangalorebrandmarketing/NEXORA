import { z } from "zod";

const money = z.coerce.number().min(0).max(100_000_000);
const hours = z.coerce.number().min(0).max(100_000);
const qty = z.coerce.number().min(0).max(100_000);
const billing = z.enum(["one_time", "monthly"]);
const text = (max: number) => z.string().trim().min(1).max(max);
const optText = (max: number) => z.string().trim().max(max).optional().transform((v) => v || null);
const optUuid = z.union([z.uuid(), z.literal(""), z.null()]).optional().transform((v) => v || null);
const bool = z.union([z.boolean(), z.literal("on"), z.literal("true"), z.literal("false"), z.literal("")]).optional()
  .transform((v) => v === true || v === "on" || v === "true");

export const estimateCreateSchema = z.object({
  title: text(200),
  prepared_for: text(200),
  lead_id: optUuid,
});
export const estimateMetaSchema = z.object({
  id: z.uuid(),
  title: text(200),
  prepared_for: text(200),
  notes: optText(4000),
  valid_until: z.iso.date().optional().or(z.literal("")).transform((v) => v || null),
  tax_percent: z.union([z.literal(""), z.coerce.number().min(0).max(100)]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
});
export const estimateLineSchema = z.object({
  block_id: z.uuid(),
  block_title: text(160),
  kind: z.enum(["base", "driver", "addon", "custom"]),
  estimator_service_id: optUuid,
  source_id: optUuid,
  label: text(200),
  unit: z.string().trim().max(30).nullable().optional().transform((v) => v || null),
  quantity: qty,
  hours_per_unit: hours,
  price_per_unit: money,
  billing,
  complimentary: z.boolean().default(false),
});
export const saveLinesSchema = z.object({
  id: z.uuid(),
  adjustment: money.default(0),
  lines: z.array(estimateLineSchema).max(300),
});
export const copyToQuoteSchema = z.object({ id: z.uuid(), quotation_id: z.uuid() });

export const settingsSchema = z.object({
  hourly_rate: money,
  tax_rule_id: optUuid,
  validity_days: z.coerce.number().int().min(1).max(365),
  rates_confirmed: bool,
});
export const rateServiceSchema = z.object({
  id: optUuid,
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,59}$/, "Lowercase letters, numbers and dashes"),
  name: text(120),
  category: text(60),
  description: optText(1000),
  base_label: optText(160),
  base_hours: hours,
  base_price: money,
  base_billing: billing,
  position: z.coerce.number().int().min(0).max(1000).default(0),
  active: bool,
});
export const driverSchema = z.object({
  id: optUuid,
  estimator_service_id: z.uuid(),
  label: text(160),
  unit: text(30),
  hours_per_unit: hours,
  price_per_unit: money,
  billing,
  default_qty: qty,
  help: optText(300),
  position: z.coerce.number().int().min(0).max(1000).default(0),
  active: bool,
});
export const addonSchema = z.object({
  id: optUuid,
  estimator_service_id: optUuid,
  name: text(160),
  unit: text(30),
  hours_per_unit: hours,
  price_per_unit: money,
  billing,
  description: optText(300),
  position: z.coerce.number().int().min(0).max(1000).default(0),
  active: bool,
});
