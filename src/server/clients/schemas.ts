import { z } from "zod";

const txt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
export const ENTITY_TYPES = ["individual", "proprietorship", "partnership", "llp", "private_limited", "public_limited", "trust_society", "government", "other"] as const;
export const ENTITY_LABELS: Record<(typeof ENTITY_TYPES)[number], string> = {
  individual: "Individual", proprietorship: "Sole proprietorship", partnership: "Partnership firm", llp: "LLP",
  private_limited: "Private limited company", public_limited: "Public limited company", trust_society: "Trust / society",
  government: "Government body", other: "Other",
};
const triBool = z.enum(["", "yes", "no"]).optional().transform((v) => (v === "yes" ? true : v === "no" ? false : null));

export const clientProfileSchema = z.object({
  id: z.uuid(),
  display_name: z.string().trim().min(1).max(200),
  legal_name: txt(300),
  entity_type: z.union([z.enum(ENTITY_TYPES), z.literal("")]).optional().transform((v) => v || null),
  gst_registered: triBool,
  gstin: z.union([z.string().trim().toUpperCase().regex(/^[0-9]{2}[A-Z0-9]{13}$/, "GSTIN is 15 characters, starting with the 2-digit state code."), z.literal("")]).optional().transform((v) => v || null),
  pan: z.union([z.string().trim().toUpperCase().regex(/^[A-Z]{5}[0-9]{4}[A-Z]$/, "PAN looks like ABCDE1234F."), z.literal("")]).optional().transform((v) => v || null),
  po_required: z.coerce.boolean().default(false),
  billing_address: txt(1000),
  website: z.union([z.url({ protocol: /^https?$/ }), z.literal("")]).optional().transform((v) => v || null),
  social_links: txt(2000),
}).refine((d) => !d.gstin || d.gst_registered === true, { message: "Mark the client as GST registered to store a GSTIN.", path: ["gstin"] });

export const contactSchema = z.object({
  client_id: z.uuid(),
  full_name: z.string().trim().min(1).max(200),
  designation: txt(120),
  email: z.union([z.email(), z.literal("")]).optional().transform((v) => v || null),
  phone_e164: z.union([z.string().regex(/^\+[1-9][0-9]{6,14}$/, "Use international format, e.g. +919812345678."), z.literal("")]).optional().transform((v) => v || null),
  is_signatory: z.coerce.boolean().default(false),
  is_billing: z.coerce.boolean().default(false),
});

const PASSWORDISH = /(password|passwd|pwd|passcode|otp)\s*[:=]/i;
export const itemAnswerSchema = z.object({
  id: z.uuid(),
  value_text: z.string().trim().max(10000).refine((v) => !PASSWORDISH.test(v), "Never share passwords or OTPs here. Add BBM as a user on the platform instead."),
});
export const itemReviewSchema = z.object({
  id: z.uuid(),
  status: z.enum(["verified", "rejected", "not_applicable", "pending"]),
  review_note: z.string().trim().max(1000).optional(),
}).refine((d) => d.status !== "rejected" || d.review_note, { message: "Say what is missing.", path: ["review_note"] });

export const TEMPLATE_KINDS = ["mou", "agreement", "sow", "nda"] as const;
export const TEMPLATE_LABELS: Record<(typeof TEMPLATE_KINDS)[number], string> = { mou: "MOU", agreement: "Agreement", sow: "Statement of work", nda: "NDA" };
export const templateSchema = z.object({
  kind: z.enum(TEMPLATE_KINDS),
  name: z.string().trim().min(1).max(200),
  body: z.string().min(1, "Paste BBM's approved template text.").max(200000),
  notes: txt(2000),
});
export const agreementCreateSchema = z.object({ client_id: z.uuid(), template_id: z.uuid(), title: z.string().trim().min(1).max(300) });
export const agreementBodySchema = z.object({ id: z.uuid(), body: z.string().min(1).max(300000) });
export const signatureRequestSchema = z.object({
  agreement_id: z.uuid(),
  signer_name: z.string().trim().min(1).max(200),
  signer_email: z.union([z.email(), z.literal("")]).optional().transform((v) => v || ""),
  signer_designation: z.string().trim().max(120).optional().transform((v) => v ?? ""),
});
export const signatureRecordSchema = z.object({
  request_id: z.uuid(),
  agreement_id: z.uuid(),
  outcome: z.enum(["signed", "declined", "cancelled"]),
  evidence: z.string().trim().max(2000).optional().transform((v) => v ?? ""),
}).refine((d) => d.outcome !== "signed" || d.evidence.length >= 5, { message: "Describe the evidence: who signed, when, and how you received the signed copy.", path: ["evidence"] });
