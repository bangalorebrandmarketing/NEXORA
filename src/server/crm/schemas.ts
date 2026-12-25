import { z } from "zod";

export const LEAD_STATUSES = [
  "new", "contact_attempted", "connected", "interested", "qualified", "discovery_scheduled",
  "opportunity", "proposal_in_progress", "proposal_sent", "negotiation", "converted",
  "nurture", "lost", "archived",
] as const;
export type LeadStatus = (typeof LEAD_STATUSES)[number];

export const STATUS_LABELS: Record<LeadStatus, string> = {
  new: "New / unreviewed",
  contact_attempted: "Contact attempted",
  connected: "Connected",
  interested: "Interested / potential",
  qualified: "Qualified",
  discovery_scheduled: "Discovery scheduled",
  opportunity: "Opportunity",
  proposal_in_progress: "Proposal in progress",
  proposal_sent: "Proposal sent",
  negotiation: "Negotiation",
  converted: "Converted",
  nurture: "Nurture",
  lost: "Lost / disqualified",
  archived: "Archived",
};

/** Statuses a user may set by hand. Qualified and later stages need a qualification review. */
export const MANUAL_STATUSES = ["new", "contact_attempted", "connected", "interested", "nurture", "lost", "archived"] as const;
export const POST_QUALIFICATION_STATUSES = [
  "discovery_scheduled", "opportunity", "proposal_in_progress", "proposal_sent", "negotiation",
] as const;

export const CALL_OUTCOMES = [
  "connected", "no_answer", "switched_off", "busy", "wrong_number",
  "call_back_requested", "not_interested", "interested",
] as const;
export type CallOutcome = (typeof CALL_OUTCOMES)[number];
export const OUTCOME_LABELS: Record<CallOutcome, string> = {
  connected: "Attended / connected",
  no_answer: "No answer / not attended",
  switched_off: "Switched off",
  busy: "Busy",
  wrong_number: "Wrong number",
  call_back_requested: "Call back requested",
  not_interested: "Not interested",
  interested: "Interested",
};

export const QUALIFICATION_CRITERIA = [
  ["business_fit", "Business fit"],
  ["specific_requirement", "Specific requirement"],
  ["budget", "Budget"],
  ["decision_authority", "Decision authority"],
  ["timeline", "Timeline"],
  ["genuine_intent", "Genuine intent"],
  ["next_step", "Agreed next step"],
] as const;
export type CriterionKey = (typeof QUALIFICATION_CRITERIA)[number][0];

const optText = (max = 500) =>
  z.preprocess((v) => (typeof v === "string" && v.trim() === "" ? undefined : v), z.string().trim().max(max).optional());

export const leadInputSchema = z
  .object({
    contact_name: optText(200),
    company_name: optText(200),
    phone: optText(40),
    email: z.preprocess((v) => (v === "" ? undefined : v), z.email().max(254).optional()),
    website: optText(300),
    location: optText(200),
    industry: optText(120),
    requirement: optText(4000),
    source: z.string().regex(/^[a-z_]+$/),
    source_detail: optText(300),
    campaign_id: optText(120),
    campaign_name: optText(300),
    utm_source: optText(200),
    utm_medium: optText(200),
    utm_campaign: optText(200),
    utm_term: optText(200),
    utm_content: optText(200),
    referral_partner_id: z.uuid().optional(),
    priority: z.coerce.number().int().min(1).max(9).optional(),
    owner_id: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
    tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
    consent_marketing: z.coerce.boolean().default(false),
    consent_text: optText(1000),
    default_country: z.string().regex(/^[A-Z]{2}$/).default("IN"),
  })
  .refine((v) => v.contact_name || v.company_name || v.phone || v.email, {
    message: "Add at least a name, company, phone or email.",
    path: ["contact_name"],
  });
export type LeadInput = z.infer<typeof leadInputSchema>;

export const leadUpdateSchema = z.object({
  id: z.uuid(),
  contact_name: optText(200),
  company_name: optText(200),
  phone: optText(40),
  email: z.preprocess((v) => (v === "" ? undefined : v), z.email().max(254).optional()),
  website: optText(300),
  location: optText(200),
  industry: optText(120),
  requirement: optText(4000),
  priority: z.coerce.number().int().min(1).max(9),
  tags: z.array(z.string().trim().min(1).max(40)).max(20).default([]),
});

export const callLogSchema = z
  .object({
    lead_id: z.uuid(),
    outcome: z.enum(CALL_OUTCOMES),
    notes: optText(4000),
    phone_dialled: optText(40),
    called_at: z.coerce.date().optional(),
    next_followup_at: z.preprocess((v) => (v === "" || v == null ? undefined : v), z.coerce.date().optional()),
    client_request_id: z.string().min(8).max(64),
  })
  .superRefine((v, ctx) => {
    if (["connected", "interested", "not_interested"].includes(v.outcome) && !v.notes) {
      ctx.addIssue({ code: "custom", path: ["notes"], message: "Notes are required for this outcome." });
    }
    if (["no_answer", "switched_off", "busy"].includes(v.outcome)) {
      if (!v.next_followup_at) ctx.addIssue({ code: "custom", path: ["next_followup_at"], message: "Set a retry date." });
      if (!v.notes) ctx.addIssue({ code: "custom", path: ["notes"], message: "Add a short note." });
    }
    if (v.outcome === "call_back_requested" && !v.next_followup_at) {
      ctx.addIssue({ code: "custom", path: ["next_followup_at"], message: "Set the call-back date and time." });
    }
  });

export const followupCreateSchema = z.object({
  lead_id: z.uuid(),
  kind: z.enum(["call", "email", "meeting", "whatsapp", "other"]).default("call"),
  due_at: z.coerce.date(),
  reminder_minutes_before: z.coerce.number().int().min(0).max(10080).default(30),
  note: optText(1000),
  assigned_to: z.preprocess((v) => (v === "" ? undefined : v), z.uuid().optional()),
});

export const qualificationSchema = z.object({
  lead_id: z.uuid(),
  decision: z.enum(["approved", "rejected", "needs_more_info"]),
  criteria: z.object(
    Object.fromEntries(QUALIFICATION_CRITERIA.map(([k]) => [k, z.coerce.boolean().default(false)])) as Record<
      CriterionKey,
      z.ZodDefault<z.ZodCoercedBoolean>
    >,
  ),
  criteria_notes: z.record(z.string(), z.string().max(1000)).default({}),
  reason: optText(2000),
});
