import { z } from "zod";

const txt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
const date = z.iso.date();
export const UNUSED_POLICIES = ["expire", "carry_forward", "require_approval"] as const;
export const UNUSED_LABELS: Record<(typeof UNUSED_POLICIES)[number], string> = {
  expire: "Unused items expire at period end",
  carry_forward: "Unused items carry into the next period",
  require_approval: "An approver decides each unused item",
};
export const FREQUENCIES = ["monthly", "quarterly", "custom"] as const;
export const COMMITMENT_KINDS = ["digital_content", "reel", "strategy", "report", "print", "shoot", "web_update", "other"] as const;
export const DELIVERABLE_FLOW: Record<string, { to: string; label: string }[]> = {
  planned: [{ to: "production", label: "Start production" }],
  production: [{ to: "internal_qa", label: "Send to internal QA" }],
  internal_qa: [{ to: "submitted", label: "QA passed" }, { to: "production", label: "Back to production" }],
  submitted: [{ to: "awaiting_client", label: "Send to client for review" }],
  revision: [{ to: "production", label: "Rework" }, { to: "internal_qa", label: "Rework done → QA" }],
  approved: [{ to: "publishing", label: "Production / publishing" }, { to: "delivered", label: "Mark delivered" }],
  publishing: [{ to: "delivered", label: "Mark delivered" }],
  delivered: [{ to: "closed", label: "Close" }],
};

export const engagementCreateSchema = z.object({
  client_id: z.uuid(),
  quotation_id: z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || null),
  type: z.enum(["one_time", "retainer"]),
  title: z.string().trim().min(1).max(300),
  start_date: date,
  original_end_date: date,
  period_frequency: z.union([z.enum(FREQUENCIES), z.literal("")]).optional().transform((v) => v || null),
  custom_period_days: z.union([z.coerce.number().int().min(7).max(366), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  unused_policy: z.union([z.enum(UNUSED_POLICIES), z.literal("")]).optional().transform((v) => v || null),
  payment_condition: txt(500),
  billing_frequency: txt(200),
  renewal_rule: txt(1000),
  scope: txt(10000),
  exclusions: txt(5000),
  acceptance_criteria: txt(5000),
}).refine((d) => d.original_end_date >= d.start_date, { message: "The end date is before the start date.", path: ["original_end_date"] })
  .refine((d) => d.type === "one_time" || d.period_frequency, { message: "Choose how often a retainer period runs.", path: ["period_frequency"] })
  .refine((d) => d.type === "one_time" || d.unused_policy, { message: "Choose the unused-deliverable policy written in the agreement. There is no default.", path: ["unused_policy"] })
  .refine((d) => d.period_frequency !== "custom" || d.custom_period_days, { message: "Give the custom period length in days.", path: ["custom_period_days"] });

export const commitmentSchema = z.object({
  engagement_id: z.uuid(),
  service_id: z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || null),
  name: z.string().trim().min(1).max(200),
  kind: z.enum(COMMITMENT_KINDS),
  quantity: z.coerce.number().int().min(1).max(500),
  due_anchor: z.enum(["spread", "period_start", "period_end"]).default("spread"),
  due_offset_days: z.coerce.number().int().min(-60).max(60).default(0),
  review_days: z.coerce.number().int().min(0).max(30).default(2),
});

export const deliverableSchema = z.object({
  engagement_id: z.uuid(),
  title: z.string().trim().min(1).max(300),
  kind: z.enum(COMMITMENT_KINDS),
  original_due_date: date,
  review_days: z.coerce.number().int().min(0).max(30).default(2),
  acceptance: txt(2000),
});

export const amendmentSchema = z.object({
  engagement_id: z.uuid(),
  kind: z.enum(["pause", "resume", "renewal", "termination", "date_change"]),
  reason: z.string().trim().min(5).max(2000),
  effective_date: date,
  new_end_date: z.union([date, z.literal("")]).optional().transform((v) => v || null),
  evidence: txt(1000),
});

export const clientDecisionSchema = z.object({
  id: z.uuid(),
  approve: z.coerce.boolean(),
  note: z.string().trim().max(2000).default(""),
});

export const delaySchema = z.object({
  engagement_id: z.uuid(),
  deliverable_id: z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || null),
  cause: z.enum(["client_approval_late", "client_inputs_late", "internal", "vendor", "other"]),
  days_late: z.coerce.number().int().min(0).max(365),
  description: z.string().trim().min(5).max(2000),
  proposed_new_date: z.union([date, z.literal("")]).optional().transform((v) => v || null),
});
