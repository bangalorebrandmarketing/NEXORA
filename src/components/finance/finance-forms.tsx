"use client";
import { useState } from "react";
import * as A from "@/app/(app)/finance/actions";
import { EXPENSE_CATEGORIES, METHOD_LABELS, PAYMENT_METHODS } from "@/server/finance/schemas";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { f, formObj, Msg, useAction } from "@/components/sales/sales-forms";
import { humanize } from "@/lib/format";

type Opt = { id: string; label: string };
const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const plusDays = (iso: string, n: number) => new Date(Date.parse(iso) + n * 864e5).toISOString().slice(0, 10);

export function InvoiceDraftForm({ engagementId, periods }: { engagementId: string; periods: Opt[] | null }) {
  const { pending, error, run, router } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.createInvoiceDraftAction({ ...o, engagement_id: engagementId }), (d) => router.push(`/finance/invoices/${d.id}`)); }}>
      {periods && <Field label="Retainer period to bill"><Select name="period_id" required>{periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>}
      <Button variant="secondary" disabled={pending}>Draft invoice from the accepted quotation</Button>
      <Msg error={error} />
    </form>
  );
}

export function InvoiceHeaderForm({ invoice }: { invoice: { id: string; po_number: string | null; place_of_supply: string | null; payment_terms: string | null; notes: string | null } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.saveInvoiceHeaderAction({ ...o, id: invoice.id }), undefined, "Saved."); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Client PO number"><Input name="po_number" defaultValue={invoice.po_number ?? ""} /></Field>
        <Field label="Place of supply" hint="As your accountant advises"><Input name="place_of_supply" defaultValue={invoice.place_of_supply ?? ""} /></Field>
      </div>
      <Field label="Payment terms"><Textarea name="payment_terms" rows={2} defaultValue={invoice.payment_terms ?? ""} /></Field>
      <Field label="Notes on the invoice"><Textarea name="notes" rows={2} defaultValue={invoice.notes ?? ""} /></Field>
      <Msg error={error} done={done} />
      <Button variant="secondary" disabled={pending}>Save details</Button>
    </form>
  );
}

export function InvoiceLineForm({ invoiceId }: { invoiceId: string }) {
  const { pending, error, run } = useAction();
  return (
    <form className="grid gap-2 sm:grid-cols-[1fr_6rem_5rem_8rem_auto] sm:items-end" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addInvoiceLineAction({ ...o, invoice_id: invoiceId }), () => form.reset()); }}>
      <Field label="Description" error={f(error, "description")}><Input name="description" required /></Field>
      <Field label="SAC"><Input name="sac_code" /></Field>
      <Field label="Qty"><Input name="quantity" defaultValue="1" inputMode="decimal" required /></Field>
      <Field label="Rate (INR)" error={f(error, "unit_price")}><Input name="unit_price" inputMode="decimal" required /></Field>
      <Button variant="secondary" disabled={pending}>Add line</Button>
      <div className="sm:col-span-5"><Msg error={error} /></div>
    </form>
  );
}

export function TaxToggles({ invoiceId, rules, applied }: { invoiceId: string; rules: { id: string; name: string; rate: string }[]; applied: string[] }) {
  const { pending, error, run } = useAction();
  if (!rules.length) return <p className="text-sm text-muted">No tax rules are configured. An admin adds them in Settings, Finance, as BBM&apos;s accountant advises. Nothing is assumed.</p>;
  return (
    <div className="space-y-1">
      {rules.map((r) => (
        <label key={r.id} className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={applied.includes(r.id)} disabled={pending} onChange={(e) => run(() => A.setInvoiceTaxAction({ invoice_id: invoiceId, rule_id: r.id, on: e.target.checked }))} />
          {r.name} ({Number(r.rate)}%)
        </label>
      ))}
      <Msg error={error} />
    </div>
  );
}

export function IssueInvoiceForm({ id }: { id: string }) {
  const { pending, error, run } = useAction();
  const [issue, setIssue] = useState(today());
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); if (!window.confirm("Issue this invoice? It gets a number and can no longer be edited; corrections need a credit note.")) return; run(() => A.issueInvoiceAction({ ...o, id })); }}>
      <Field label="Invoice date"><Input type="date" name="issue_date" value={issue} onChange={(e) => setIssue(e.target.value)} required /></Field>
      <Field label="Due date" error={f(error, "due_date")}><Input type="date" name="due_date" defaultValue={plusDays(today(), 14)} required /></Field>
      <Button disabled={pending}>Issue invoice</Button>
      <div className="w-full"><Msg error={error} /></div>
    </form>
  );
}

export function ReasonForm({ label, button, onSubmit, amount }: { label: string; button: string; amount?: boolean; onSubmit: (o: Record<string, unknown>) => ReturnType<typeof A.voidInvoiceAction> }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => onSubmit(o), () => form.reset(), "Done."); }}>
      {amount && <Field label="Amount (INR)" error={f(error, "amount")}><Input name="amount" inputMode="decimal" required className="w-32" /></Field>}
      <Field label={label} error={f(error, "reason")}><Input name="reason" required className="w-72" /></Field>
      <Button variant="secondary" disabled={pending}>{button}</Button>
      <div className="w-full"><Msg error={error} done={done} /></div>
    </form>
  );
}

export function VoidInvoiceForm({ id }: { id: string }) {
  return <ReasonForm label="Reason for voiding" button="Void invoice" onSubmit={(o) => A.voidInvoiceAction({ ...o, id })} />;
}
export function CreditNoteForm({ invoiceId }: { invoiceId: string }) {
  return <ReasonForm label="Reason" button="Issue credit note" amount onSubmit={(o) => A.creditNoteAction({ ...o, invoice_id: invoiceId })} />;
}

export function PaymentForm({ clients, invoices, fixedClient, fixedInvoice }: {
  clients?: Opt[]; invoices?: { id: string; label: string; client_id: string; balance: number }[]; fixedClient?: string; fixedInvoice?: { id: string; balance: number };
}) {
  const { pending, error, done, run } = useAction();
  const [client, setClient] = useState(fixedClient ?? clients?.[0]?.id ?? "");
  const choices = (invoices ?? []).filter((i) => i.client_id === client);
  return (
    <form className="space-y-3" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.recordPaymentAction({ ...o, client_id: client, invoice_id: fixedInvoice?.id ?? o.invoice_id }), () => form.reset(), "Payment recorded."); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        {!fixedClient && <Field label="Client"><Select value={client} onChange={(e) => setClient(e.target.value)} required>{clients?.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select></Field>}
        <Field label="Received on" error={f(error, "received_on")}><Input type="date" name="received_on" defaultValue={today()} max={today()} required /></Field>
        <Field label="Amount received (INR)" error={f(error, "amount")}><Input name="amount" inputMode="decimal" required /></Field>
        <Field label="Method"><Select name="method">{PAYMENT_METHODS.map((m) => <option key={m} value={m}>{METHOD_LABELS[m]}</option>)}</Select></Field>
        <Field label="Reference (UTR, cheque no.)" error={f(error, "reference")}><Input name="reference" required /></Field>
        <Field label="TDS deducted by client (INR)" hint="Only if the client deducted it"><Input name="tds_amount" inputMode="decimal" defaultValue="0" /></Field>
      </div>
      <Field label="Evidence" error={f(error, "evidence")} hint="Where this payment is shown: bank statement line, remittance advice, gateway report. Email or AI cannot record money received."><Textarea name="evidence" rows={2} required /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {!fixedInvoice && <Field label="Apply to invoice (optional)"><Select name="invoice_id"><option value="">Leave unallocated</option>{choices.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</Select></Field>}
        <Field label="Amount to apply (INR)" error={f(error, "allocate")}><Input name="allocate" inputMode="decimal" defaultValue={fixedInvoice ? String(fixedInvoice.balance) : "0"} /></Field>
      </div>
      <Msg error={error} done={done} />
      <Button disabled={pending}>Record payment</Button>
    </form>
  );
}

export function AllocateForm({ paymentId, invoices, max }: { paymentId: string; invoices: Opt[]; max: number }) {
  const { pending, error, run } = useAction();
  if (!invoices.length) return null;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.allocatePaymentAction({ ...o, payment_id: paymentId })); }}>
      <Select name="invoice_id" aria-label="Invoice">{invoices.map((i) => <option key={i.id} value={i.id}>{i.label}</option>)}</Select>
      <Input name="amount" inputMode="decimal" defaultValue={String(max)} className="w-28" aria-label="Amount" />
      <Button variant="secondary" disabled={pending}>Apply</Button>
      <Msg error={error} />
    </form>
  );
}

export function ExpenseForm({ engagements }: { engagements: Opt[] }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addExpenseAction(o), () => form.reset(), "Expense recorded."); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Date"><Input type="date" name="spent_on" defaultValue={today()} required /></Field>
        <Field label="Category"><Select name="category">{EXPENSE_CATEGORIES.map((c) => <option key={c} value={c}>{humanize(c)}</option>)}</Select></Field>
        <Field label="Vendor" error={f(error, "vendor")}><Input name="vendor" required /></Field>
        <Field label="Amount (INR, before tax)" error={f(error, "amount")}><Input name="amount" inputMode="decimal" required /></Field>
        <Field label="Tax on the bill (INR)"><Input name="tax_amount" inputMode="decimal" defaultValue="0" /></Field>
        <Field label="Engagement" hint="Empty = overhead"><Select name="engagement_id"><option value="">Overhead (no engagement)</option>{engagements.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</Select></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Bill / reference no."><Input name="reference" /></Field>
        <Field label="Description"><Input name="description" /></Field>
      </div>
      <Msg error={error} done={done} />
      <Button disabled={pending}>Add expense</Button>
    </form>
  );
}

export function ToolForm() {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addToolAction(o), () => form.reset(), "Subscription added."); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Tool / vendor" error={f(error, "vendor")}><Input name="vendor" required /></Field>
        <Field label="Plan"><Input name="plan" /></Field>
        <Field label="Monthly cost (INR)"><Input name="monthly_cost" inputMode="decimal" /></Field>
        <Field label="Billing cycle"><Select name="billing_cycle"><option value="monthly">Monthly</option><option value="quarterly">Quarterly</option><option value="yearly">Yearly</option></Select></Field>
        <Field label="Next renewal"><Input type="date" name="renewal_date" /></Field>
        <Field label="Seats"><Input name="seats" inputMode="numeric" /></Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who uses it"><Input name="users" /></Field>
        <Field label="Limits (credits, storage)"><Input name="limits" /></Field>
      </div>
      <Msg error={error} done={done} />
      <Button disabled={pending}>Add subscription</Button>
    </form>
  );
}

export function ToolAllocationForm({ subscriptionId, engagements }: { subscriptionId: string; engagements: Opt[] }) {
  const { pending, error, run } = useAction();
  if (!engagements.length) return null;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.allocateToolAction({ ...o, subscription_id: subscriptionId })); }}>
      <Select name="engagement_id" aria-label="Engagement">{engagements.map((g) => <option key={g.id} value={g.id}>{g.label}</option>)}</Select>
      <Input name="share_percent" inputMode="decimal" placeholder="% share" className="w-24" aria-label="Share percent" required />
      <Button variant="secondary" disabled={pending}>Allocate</Button>
      <Msg error={error} />
    </form>
  );
}

export function PayContractorForm({ manpowerId, rows }: { manpowerId: string; rows: { id: string; label: string; amount: number | null }[] }) {
  const { pending, error, done, run } = useAction();
  const [picked, setPicked] = useState<string[]>(rows.filter((r) => r.amount !== null).map((r) => r.id));
  const total = rows.filter((r) => picked.includes(r.id)).reduce((s, r) => s + (r.amount ?? 0), 0);
  return (
    <form className="space-y-2" onSubmit={(e) => { const o = formObj(e); run(() => A.payContractorAction({ ...o, manpower_id: manpowerId, payable_ids: picked }), () => setPicked([]), "Payment recorded."); }}>
      <ul className="space-y-1 text-sm">{rows.map((r) => (
        <li key={r.id}><label className="flex items-center gap-2"><input type="checkbox" disabled={r.amount === null} checked={picked.includes(r.id)} onChange={(e) => setPicked((p) => e.target.checked ? [...p, r.id] : p.filter((x) => x !== r.id))} />{r.label}</label></li>
      ))}</ul>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Paid on"><Input type="date" name="paid_on" defaultValue={today()} required /></Field>
        <Field label="Payment reference" error={f(error, "reference")}><Input name="reference" required /></Field>
        <Button disabled={pending || !picked.length}>Record payout of INR {total.toLocaleString("en-IN")}</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

export function TaxRuleForm() {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.saveTaxRuleAction(o), () => form.reset(), "Tax rule added."); }}>
      <Field label="Name as printed on invoices" error={f(error, "name")}><Input name="name" required /></Field>
      <Field label="Rate (%)" error={f(error, "rate")}><Input name="rate" inputMode="decimal" required className="w-24" /></Field>
      <Field label="Basis / note (who advised it)"><Input name="notes" className="w-72" /></Field>
      <Button disabled={pending}>Add tax rule</Button>
      <div className="w-full"><Msg error={error} done={done} /></div>
    </form>
  );
}
