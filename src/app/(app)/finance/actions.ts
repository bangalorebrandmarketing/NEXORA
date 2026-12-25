"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as F from "@/server/finance/finance";
import {
  allocateSchema, creditNoteSchema, expenseSchema, invoiceDraftSchema, invoiceHeaderSchema, invoiceLineSchema, issueSchema, payContractorSchema,
  paymentSchema, taxRuleSchema, toolAllocationSchema, toolSchema, voidSchema,
} from "@/server/finance/schemas";

const id = z.uuid();
const inv = (i: string) => { revalidatePath(`/finance/invoices/${i}`); revalidatePath("/finance"); };

export async function createInvoiceDraftAction(input: unknown) {
  return runAction(invoiceDraftSchema, input, async (ctx, d) => { const r = await F.createInvoiceDraft(ctx, d.engagement_id, d.period_id); revalidatePath(`/engagements/${d.engagement_id}`); revalidatePath("/finance"); return r; });
}
export async function saveInvoiceHeaderAction(input: unknown) {
  return runAction(invoiceHeaderSchema, input, async (ctx, d) => { await F.saveInvoiceHeader(ctx, d); inv(d.id); return { id: d.id }; });
}
export async function addInvoiceLineAction(input: unknown) {
  return runAction(invoiceLineSchema, input, async (ctx, d) => { await F.addInvoiceLine(ctx, d); inv(d.invoice_id); return { ok: true }; });
}
export async function removeInvoiceLineAction(input: unknown) {
  return runAction(z.object({ id, invoice_id: id }), input, async (ctx, d) => { await F.removeInvoiceLine(ctx, d.id); inv(d.invoice_id); return { ok: true }; });
}
export async function setInvoiceTaxAction(input: unknown) {
  return runAction(z.object({ invoice_id: id, rule_id: id, on: z.boolean() }), input, async (ctx, d) => { await F.setInvoiceTax(ctx, d.invoice_id, d.rule_id, d.on); inv(d.invoice_id); return { ok: true }; });
}
export async function deleteDraftInvoiceAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, d) => { await F.deleteDraftInvoice(ctx, d.id); revalidatePath("/finance"); return { ok: true }; });
}
export async function issueInvoiceAction(input: unknown) {
  return runAction(issueSchema, input, async (ctx, d) => { const r = await F.issueInvoice(ctx, d); inv(d.id); return r; });
}
export async function voidInvoiceAction(input: unknown) {
  return runAction(voidSchema, input, async (ctx, d) => { await F.voidInvoice(ctx, d); inv(d.id); return { ok: true }; });
}
export async function creditNoteAction(input: unknown) {
  return runAction(creditNoteSchema, input, async (ctx, d) => { await F.issueCreditNote(ctx, d); inv(d.invoice_id); return { ok: true }; });
}
export async function recordPaymentAction(input: unknown) {
  return runAction(paymentSchema, input, async (ctx, d) => { const r = await F.recordPayment(ctx, d); revalidatePath("/finance/payments"); if (d.invoice_id) inv(d.invoice_id); return r; });
}
export async function allocatePaymentAction(input: unknown) {
  return runAction(allocateSchema, input, async (ctx, d) => { await F.allocatePayment(ctx, d); revalidatePath("/finance/payments"); inv(d.invoice_id); return { ok: true }; });
}
export async function saveTaxRuleAction(input: unknown) {
  return runAction(taxRuleSchema, input, async (ctx, d) => { await F.saveTaxRule(ctx, d); revalidatePath("/settings/finance"); return { ok: true }; });
}
export async function setTaxRuleActiveAction(input: unknown) {
  return runAction(z.object({ id, active: z.boolean() }), input, async (ctx, d) => { await F.setTaxRuleActive(ctx, d.id, d.active); revalidatePath("/settings/finance"); return { ok: true }; });
}
export async function addExpenseAction(input: unknown) {
  return runAction(expenseSchema, input, async (ctx, d) => { await F.addExpense(ctx, d); revalidatePath("/finance/expenses"); return { ok: true }; });
}
export async function addToolAction(input: unknown) {
  return runAction(toolSchema, input, async (ctx, d) => { await F.addTool(ctx, d); revalidatePath("/finance/tools"); return { ok: true }; });
}
export async function setToolStatusAction(input: unknown) {
  return runAction(z.object({ id, status: z.enum(["active", "cancelled"]) }), input, async (ctx, d) => { await F.setToolStatus(ctx, d.id, d.status); revalidatePath("/finance/tools"); return { ok: true }; });
}
export async function allocateToolAction(input: unknown) {
  return runAction(toolAllocationSchema, input, async (ctx, d) => { await F.allocateTool(ctx, d); revalidatePath("/finance/tools"); return { ok: true }; });
}
export async function payContractorAction(input: unknown) {
  return runAction(payContractorSchema, input, async (ctx, d) => { const r = await F.payContractor(ctx, d); revalidatePath("/finance/payouts"); return r; });
}
