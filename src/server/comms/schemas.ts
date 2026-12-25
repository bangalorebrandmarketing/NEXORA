import { z } from "zod";

const optUuid = z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || null);
const addressList = z.string().trim().max(2000).optional().transform((v, c) => {
  const list = (v ?? "").split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
  for (const a of list) if (!/^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$/.test(a)) { c.addIssue({ code: "custom", message: `${a} is not an email address.` }); return z.NEVER; }
  return [...new Set(list)];
});

export const PURPOSES = ["proposal_brd", "agreement_advance", "onboarding", "commencement_progress", "asset_reminder_delay", "change_request", "deliverable_handover", "renewal", "invoice", "other"] as const;
export const PURPOSE_LABELS: Record<string, string> = {
  proposal_brd: "Proposal / BRD", agreement_advance: "Agreement and advance", onboarding: "Onboarding", commencement_progress: "Commencement / progress",
  asset_reminder_delay: "Asset reminder / delay", change_request: "Change request", deliverable_handover: "Deliverable / handover", renewal: "Renewal", invoice: "Invoice", other: "Other",
};

export const templateSchema = z.object({
  purpose: z.enum(PURPOSES),
  name: z.string().trim().min(1).max(120),
  subject: z.string().trim().min(1).max(300),
  body: z.string().trim().min(1).max(20000),
});
export const emailDraftSchema = z.object({
  id: optUuid,
  purpose: z.union([z.enum(PURPOSES), z.literal("")]).optional().transform((v) => v || null),
  template_id: optUuid,
  client_id: optUuid,
  engagement_id: optUuid,
  to: addressList.refine((v) => v.length > 0, "Add at least one recipient."),
  cc: addressList,
  bcc: addressList,
  subject: z.string().trim().min(1, "Add a subject.").max(300),
  body: z.string().trim().min(1, "Write the message.").max(50000),
});
export const whatsappDraftSchema = z.object({ conversation_id: z.uuid(), body: z.string().trim().min(1, "Write the reply.").max(4096) });
export const attachmentSchema = z.object({ draft_id: z.uuid(), kind: z.enum(["quotation", "agreement", "invoice"]), ref_id: z.uuid(), label: z.string().trim().min(1).max(200) });
export const decisionSchema = z.object({ id: z.uuid(), approve: z.coerce.boolean(), note: z.string().trim().max(2000).optional(), seen_hash: z.string().min(1) })
  .refine((d) => d.approve || (d.note ?? "").length > 0, { message: "Say what needs changing.", path: ["note"] });
