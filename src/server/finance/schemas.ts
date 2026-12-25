import { z } from "zod";

const txt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
const optUuid = z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || null);
const money = z.coerce.number().positive("Enter an amount above zero.").max(1e12);

export const PAYMENT_METHODS = ["bank_transfer", "upi", "cheque", "cash", "card", "gateway", "other"] as const;
export const EXPENSE_CATEGORIES = ["vendor_bill", "subscription", "media_spend", "travel", "production", "office", "other"] as const;
export const INVOICE_STATUSES = ["draft", "issued", "partially_paid", "paid", "void"] as const;

export const taxRuleSchema = z.object({
  name: z.string().trim().min(1).max(60),
  rate: z.coerce.number().min(0).max(100),
  notes: txt(500),
});
export const invoiceDraftSchema = z.object({ engagement_id: z.uuid(), period_id: optUuid });
export const invoiceHeaderSchema = z.object({
  id: z.uuid(),
  po_number: txt(80),
  place_of_supply: txt(80),
  payment_terms: txt(2000),
  notes: txt(2000),
});
export const invoiceLineSchema = z.object({
  invoice_id: z.uuid(),
  description: z.string().trim().min(1).max(500),
  sac_code: txt(20),
  quantity: z.coerce.number().positive().max(1e6),
  unit_price: z.coerce.number().min(0).max(1e12),
});
export const issueSchema = z.object({ id: z.uuid(), issue_date: z.iso.date(), due_date: z.iso.date() })
  .refine((d) => d.due_date >= d.issue_date, { message: "The due date is before the invoice date.", path: ["due_date"] });
export const voidSchema = z.object({ id: z.uuid(), reason: z.string().trim().min(5, "Give the reason.").max(1000) });
export const creditNoteSchema = z.object({ invoice_id: z.uuid(), amount: money, reason: z.string().trim().min(5, "Give the reason.").max(1000) });

export const paymentSchema = z.object({
  client_id: z.uuid(),
  received_on: z.iso.date(),
  amount: money,
  method: z.enum(PAYMENT_METHODS),
  reference: z.string().trim().min(3, "Enter the UTR, cheque number or gateway reference.").max(120),
  evidence: z.string().trim().min(5, "Say where this payment is shown (bank statement line, remittance advice).").max(1000),
  tds_amount: z.coerce.number().min(0).max(1e12).default(0),
  invoice_id: optUuid,
  allocate: z.coerce.number().min(0).max(1e12).default(0),
});
export const allocateSchema = z.object({ payment_id: z.uuid(), invoice_id: z.uuid(), amount: money });

export const expenseSchema = z.object({
  spent_on: z.iso.date(),
  category: z.enum(EXPENSE_CATEGORIES),
  vendor: z.string().trim().min(1).max(200),
  description: txt(1000),
  amount: money,
  tax_amount: z.coerce.number().min(0).max(1e12).default(0),
  engagement_id: optUuid,
  reference: txt(120),
  evidence: txt(1000),
});
export const toolSchema = z.object({
  vendor: z.string().trim().min(1).max(200),
  plan: txt(120),
  monthly_cost: z.union([z.coerce.number().min(0).max(1e9), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  billing_cycle: z.enum(["monthly", "quarterly", "yearly"]).default("monthly"),
  renewal_date: z.union([z.iso.date(), z.literal("")]).optional().transform((v) => v || null),
  seats: z.union([z.coerce.number().int().min(0).max(100000), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  users: txt(500),
  limits: txt(500),
  notes: txt(1000),
});
export const toolAllocationSchema = z.object({ subscription_id: z.uuid(), engagement_id: z.uuid(), share_percent: z.coerce.number().positive().max(100) });
export const payContractorSchema = z.object({
  manpower_id: z.uuid(),
  payable_ids: z.array(z.uuid()).min(1, "Choose the hours being paid."),
  paid_on: z.iso.date(),
  reference: z.string().trim().min(3, "Enter the payment reference.").max(120),
});

export const METHOD_LABELS: Record<string, string> = { bank_transfer: "Bank transfer", upi: "UPI", cheque: "Cheque", cash: "Cash", card: "Card", gateway: "Payment gateway", other: "Other" };
