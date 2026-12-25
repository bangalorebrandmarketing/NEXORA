import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getInvoice } from "@/server/finance/finance";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney, humanize } from "@/lib/format";
import { SmallAction } from "@/components/sales/sales-forms";
import { CreditNoteForm, InvoiceHeaderForm, InvoiceLineForm, IssueInvoiceForm, PaymentForm, TaxToggles, VoidInvoiceForm } from "@/components/finance/finance-forms";
import { METHOD_LABELS } from "@/server/finance/schemas";
import * as A from "../../actions";
import { invoiceTone } from "../../finance-nav";

export const metadata = { title: "Invoice" };

export default async function InvoicePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("finance.read");
  const { id } = await params;
  let data;
  try { data = await getInvoice(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { invoice: i, items, taxes, allocations, credits, rules } = data;
  const perms = ctx.user.permissions;
  const draft = i.status === "draft";
  const open = ["issued", "partially_paid"].includes(i.status);
  const write = perms.has("finance.write");
  const c = i.clients;
  const missingBilling = [!c.legal_name && "legal name", !c.billing_address && "billing address", c.po_required && !i.po_number && "PO number"].filter(Boolean) as string[];
  return (
    <>
      <PageHeader title={i.number ? `Invoice ${i.number}` : "Draft invoice"}
        description={`${c.display_name}${i.engagements ? ` · ${i.engagements.title}` : ""}`}
        actions={<div className="flex flex-wrap items-center gap-2"><Badge tone={invoiceTone(i.status)}>{humanize(i.status)}</Badge><a className="rounded-md border border-line bg-white px-3 py-2 text-sm" href={`/api/finance/invoices/${i.id}/pdf`} target="_blank" rel="noreferrer">PDF</a></div>} />
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          <Card className="space-y-3">
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <span>Invoice date: <b>{fmtDate(i.issue_date) || "on issue"}</b></span><span>Due: <b>{fmtDate(i.due_date) || "on issue"}</b></span>
              {i.po_number && <span>PO: <b>{i.po_number}</b></span>}
              {i.engagements && <Link className="underline" href={`/engagements/${i.engagements.id}`}>Open engagement</Link>}
              <Link className="underline" href={`/clients/${c.id}`}>Open client</Link>
            </div>
            <table className="w-full text-sm">
              <thead className="bg-blush text-left"><tr><th className="p-2">Description</th><th className="p-2">SAC</th><th className="p-2 text-right">Qty</th><th className="p-2 text-right">Rate</th><th className="p-2 text-right">Amount</th>{draft && write && <th />}</tr></thead>
              <tbody>
                {items.map((it) => (
                  <tr key={it.id} className="border-t border-line" data-testid="invoice-line">
                    <td className="p-2">{it.description}</td><td className="p-2">{it.sac_code}</td><td className="p-2 text-right">{Number(it.quantity)}</td>
                    <td className="p-2 text-right">{fmtMoney(it.unit_price)}</td><td className="p-2 text-right">{fmtMoney(it.amount)}</td>
                    {draft && write && <td className="p-2 text-right"><SmallAction label="Remove" variant="ghost" action={A.removeInvoiceLineAction.bind(null, { id: it.id, invoice_id: i.id })} /></td>}
                  </tr>
                ))}
                <tr className="border-t border-line"><td colSpan={4} className="p-2 text-right">Taxable value</td><td className="p-2 text-right">{fmtMoney(i.subtotal)}</td></tr>
                {taxes.map((t) => <tr key={t.tax_rule_id}><td colSpan={4} className="p-2 text-right">{t.name} ({Number(t.rate)}%)</td><td className="p-2 text-right">{fmtMoney(t.amount)}</td></tr>)}
                <tr className="font-semibold"><td colSpan={4} className="p-2 text-right">Total</td><td className="p-2 text-right" data-testid="invoice-total">{fmtMoney(i.total)}</td></tr>
                {!draft && <>
                  {Number(i.credited) > 0 && <tr><td colSpan={4} className="p-2 text-right">Credit notes</td><td className="p-2 text-right">− {fmtMoney(i.credited)}</td></tr>}
                  <tr><td colSpan={4} className="p-2 text-right">Received</td><td className="p-2 text-right">− {fmtMoney(i.amount_paid)}</td></tr>
                  <tr className="font-semibold"><td colSpan={4} className="p-2 text-right">Balance</td><td className="p-2 text-right" data-testid="invoice-balance">{fmtMoney(i.balance)}</td></tr>
                </>}
              </tbody>
            </table>
            {draft && write && <InvoiceLineForm invoiceId={i.id} />}
          </Card>
          {draft && write && (
            <Card className="space-y-3">
              <h2 className="font-display text-lg font-semibold">Taxes</h2>
              <TaxToggles invoiceId={i.id} rules={rules} applied={taxes.map((t) => t.tax_rule_id)} />
            </Card>
          )}
          {draft && write && <Card className="space-y-3"><h2 className="font-display text-lg font-semibold">Invoice details</h2><InvoiceHeaderForm invoice={i} /></Card>}
          {!draft && (
            <Card className="space-y-2">
              <h2 className="font-display text-lg font-semibold">Payments and credit notes</h2>
              <ul className="space-y-1 text-sm">
                {allocations.map((a) => <li key={a.payments.id}>{fmtDate(a.payments.received_on)} · {a.payments.receipt_number} · {METHOD_LABELS[a.payments.method]} {a.payments.reference} · <b>{fmtMoney(a.amount)}</b></li>)}
                {credits.map((cn) => <li key={cn.id}>{fmtDate(cn.created_at)} · Credit note {cn.number} · {cn.reason} · <b>{fmtMoney(cn.amount)}</b></li>)}
                {!allocations.length && !credits.length && <li className="text-muted">Nothing received yet.</li>}
              </ul>
            </Card>
          )}
        </div>
        <div className="space-y-4">
          {draft && write && (
            <Card className="space-y-3">
              <h2 className="font-display text-lg font-semibold">Issue</h2>
              {missingBilling.length > 0 && <Alert tone="warn">Before issuing, add the client&apos;s {missingBilling.join(", ")}.</Alert>}
              <p className="text-sm text-muted">Issuing assigns the next number for the financial year, freezes BBM&apos;s and the client&apos;s billing details, and locks the invoice.</p>
              <IssueInvoiceForm id={i.id} />
              <SmallAction label="Delete draft" variant="ghost" confirm="Delete this draft invoice?" action={A.deleteDraftInvoiceAction.bind(null, { id: i.id })} />
            </Card>
          )}
          {open && perms.has("payments.reconcile") && (
            <Card className="space-y-3"><h2 className="font-display text-lg font-semibold">Record a payment</h2><PaymentForm fixedClient={i.client_id} fixedInvoice={{ id: i.id, balance: Number(i.balance) }} /></Card>
          )}
          {open && write && <Card className="space-y-3"><h2 className="font-display text-lg font-semibold">Credit note</h2><CreditNoteForm invoiceId={i.id} /></Card>}
          {i.status === "issued" && write && Number(i.amount_paid) === 0 && Number(i.credited) === 0 && (
            <Card className="space-y-3"><h2 className="font-display text-lg font-semibold">Void</h2><p className="text-sm text-muted">Only an invoice with no payments or credits can be voided. The number stays used.</p><VoidInvoiceForm id={i.id} /></Card>
          )}
          {i.status === "void" && <Alert tone="warn">Voided: {i.void_reason}</Alert>}
        </div>
      </div>
    </>
  );
}
