import { z } from "zod";

const txt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
const money = z.coerce.number().min(0).max(1_000_000_000).multipleOf(0.01);

export const PRICING_MODELS = ["one_time", "monthly", "annual", "hourly", "per_deliverable", "package", "custom"] as const;
export const PRICING_LABELS: Record<(typeof PRICING_MODELS)[number], string> = {
  one_time: "One-time", monthly: "Monthly", annual: "Annual", hourly: "Hourly",
  per_deliverable: "Per deliverable", package: "Package", custom: "Custom",
};
export const STAGES = ["discovery", "research", "brd", "proposal", "negotiation", "won", "lost"] as const;

export const opportunityCreateSchema = z.object({
  lead_id: z.uuid(),
  title: z.string().trim().min(1, "Give the opportunity a title.").max(200),
  estimated_value: z.union([money, z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? undefined : v)),
  expected_close_date: z.iso.date().optional().or(z.literal("").transform(() => undefined)),
});

export const opportunityUpdateSchema = z.object({
  id: z.uuid(),
  stage: z.enum(STAGES).optional(),
  lost_reason: txt(1000),
  estimated_value: z.union([money, z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? undefined : v)),
}).refine((d) => d.stage !== "lost" || d.lost_reason, { message: "Give a reason when marking lost.", path: ["lost_reason"] });

export const discoverySchema = z.object({
  id: z.uuid().optional(),
  opportunity_id: z.uuid(),
  title: z.string().trim().min(1).max(200),
  meeting_at: z.string().optional().transform((v) => (v ? v : undefined)),
  attendees: txt(2000),          // one per line: Name <email>, Organisation
  meet_url: z.union([z.url({ protocol: /^https$/ }), z.literal("")]).optional().transform((v) => v || undefined),
  notes: txt(20000),
  questions: txt(10000),
  actions: txt(10000),
  next_steps: txt(10000),
  recording_consent: z.coerce.boolean().default(false),
});

export const researchSchema = z.object({
  id: z.uuid().optional(),
  opportunity_id: z.uuid(),
  industry: txt(500), business_model: txt(2000), audience: txt(2000), geography: txt(500),
  competitors: txt(4000), web_presence: txt(4000), challenges: txt(4000),
});

export const factSchema = z.object({
  research_id: z.uuid(),
  statement: z.string().trim().min(1).max(2000),
  kind: z.enum(["verified", "hypothesis"]),
  source_url: z.union([z.url({ protocol: /^https?$/ }), z.literal("")]).optional().transform((v) => v || undefined),
  source_note: txt(500),
}).refine((d) => d.kind !== "verified" || d.source_url || d.source_note, { message: "A verified fact needs a source link or note.", path: ["source_url"] });

export const BRD_SECTIONS = [
  ["objectives", "Objectives"],
  ["background", "Background"],
  ["scope", "Scope"],
  ["exclusions", "Exclusions"],
  ["dependencies", "Dependencies"],
  ["client_responsibilities", "Client responsibilities"],
  ["timelines", "Timelines"],
  ["assumptions", "Assumptions"],
  ["revisions", "Revisions"],
  ["signoff", "Sign-off"],
] as const;
export type BrdSectionKey = (typeof BRD_SECTIONS)[number][0];

export const brdDeliverableSchema = z.object({
  item: z.string().trim().min(1).max(300),
  quantity: z.string().trim().max(100).optional(),
  acceptance: z.string().trim().max(1000).optional(),
});
export const brdContentSchema = z.object({
  ...Object.fromEntries(BRD_SECTIONS.map(([k]) => [k, txt(20000)])) as Record<BrdSectionKey, ReturnType<typeof txt>>,
  deliverables: z.array(brdDeliverableSchema).max(100).default([]),
});
export type BrdContent = z.infer<typeof brdContentSchema>;

export const serviceSchema = z.object({
  id: z.uuid().optional(),
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9_-]{1,59}$/, "Use lowercase letters, numbers, - or _."),
  name: z.string().trim().min(1).max(200),
  category: z.string().trim().min(1).max(100),
  description: txt(4000),
  pricing_model: z.enum(PRICING_MODELS),
  unit_label: txt(60),
  list_price: z.union([money, z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  deliverables: txt(4000),       // one per line
  task_template: txt(4000),      // one per line: Task | role | hours
  skills: txt(1000),
  tools: txt(1000),
  standard_duration_days: z.union([z.coerce.number().int().min(1).max(3650), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  status: z.enum(["draft", "active", "retired"]).default("active"),
});

export function parseTaskTemplate(text?: string) {
  const out: { task: string; role: string; hours: number }[] = [];
  const errors: string[] = [];
  (text ?? "").split("\n").map((l) => l.trim()).filter(Boolean).forEach((line, i) => {
    const [task, role, hours] = line.split("|").map((s) => s?.trim());
    const h = Number(hours);
    if (!task || !role || !Number.isFinite(h) || h < 0 || h > 10000) errors.push(`Line ${i + 1}: use "Task | role | hours".`);
    else out.push({ task, role: role.toLowerCase(), hours: h });
  });
  return { tasks: out, errors };
}

export const quoteCreateSchema = z.object({ opportunity_id: z.uuid() });
export const quoteUpdateSchema = z.object({
  id: z.uuid(),
  valid_until: z.iso.date().optional().or(z.literal("").transform(() => undefined)),
  intro: txt(4000),
  terms: txt(10000),
  tax_label: txt(60),
  tax_percent: z.union([z.coerce.number().min(0).max(100), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
});
export const quoteItemSchema = z.object({
  quotation_id: z.uuid(),
  service_id: z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || undefined),
  name: z.string().trim().min(1).max(200),
  description: txt(2000),
  pricing_model: z.enum(PRICING_MODELS),
  quantity: z.coerce.number().positive().max(100000),
  unit_label: txt(60),
  unit_price: money,
  discount: z.union([money, z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? 0 : v)),
  complimentary: z.coerce.boolean().default(false),
});
export const itemCostSchema = z.object({
  item_id: z.uuid(),
  est_hours: z.coerce.number().min(0).max(100000),
  hourly_cost: money,
  direct_expenses: money,
  vendor_costs: money,
});

export const orgProfileSchema = z.object({
  legal_name: z.string().trim().min(1).max(200),
  brand_name: z.string().trim().min(1).max(200),
  tagline: txt(200), phone: txt(60), email: z.union([z.email(), z.literal("")]).optional().transform((v) => v || undefined),
  website: z.union([z.url({ protocol: /^https$/ }), z.literal("")]).optional().transform((v) => v || undefined),
  address: txt(500), tax_id_label: txt(60), tax_id: txt(60),
  invoice_prefix: z.string().trim().toUpperCase().regex(/^[A-Z0-9-]{1,8}$/, "1–8 letters, digits or dashes").default("BBM"),
  payment_instructions: txt(2000), default_payment_terms: txt(2000),
});
