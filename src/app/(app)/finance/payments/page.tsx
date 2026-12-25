import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listInvoices, listPayments } from "@/server/finance/finance";
import { listClients } from "@/server/clients/clients";
import { Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney } from "@/lib/format";
import { METHOD_LABELS } from "@/server/finance/schemas";
import { AllocateForm, PaymentForm } from "@/components/finance/finance-forms";
import { FinanceNav } from "../finance-nav";

export const metadata = { title: "Payments" };

export default async function PaymentsPage() {
  const ctx = await requireStaffPage("finance.read");
  const [payments, open, clients] = await Promise.all([listPayments(ctx), listInvoices(ctx, { status: "open" }), listClients(ctx)]);
  const canRecord = ctx.user.permissions.has("payments.reconcile");
  const invOpts = open.map((i) => ({ id: i.id, client_id: i.client_id, label: `${i.number} · balance ${fmtMoney(i.balance)}`, balance: Number(i.balance) }));
  return (
    <>
      <PageHeader title="Payments" description="Each payment is recorded from evidence (bank statement, remittance advice, gateway report) by someone with reconciliation rights, then applied to invoices." />
      <FinanceNav active="/finance/payments" permissions={ctx.user.permissions} />
      <div className="space-y-4">
        {canRecord && <Card className="space-y-3"><h2 className="font-display text-lg font-semibold">Record a payment</h2>
          {clients.length ? <PaymentForm clients={clients.map((c) => ({ id: c.id, label: c.legal_name ?? c.display_name }))} invoices={invOpts} /> : <Empty title="No clients yet." />}</Card>}
        <Card className="overflow-x-auto p-0">
          {payments.length === 0 ? <div className="p-4"><Empty title="No payments recorded yet." /></div> : (
            <table className="w-full text-sm">
              <thead className="bg-blush text-left"><tr><th className="p-3">Receipt</th><th className="p-3">Client</th><th className="p-3">Received</th><th className="p-3">Method / reference</th><th className="p-3 text-right">Amount</th><th className="p-3">Unapplied</th></tr></thead>
              <tbody>{payments.map((p) => (
                <tr key={p.id} className="border-t border-line align-top" data-testid="payment-row">
                  <td className="p-3 font-medium">{p.receipt_number}<div className="text-xs text-muted">{p.evidence}</div></td>
                  <td className="p-3"><Link className="underline" href={`/clients/${p.client_id}`}>{p.clients?.display_name}</Link></td>
                  <td className="p-3">{fmtDate(p.received_on)}</td>
                  <td className="p-3">{METHOD_LABELS[p.method]} · {p.reference}</td>
                  <td className="p-3 text-right">{fmtMoney(p.amount)}{Number(p.tds_amount) > 0 && <div className="text-xs text-muted">+ TDS {fmtMoney(p.tds_amount)}</div>}</td>
                  <td className="p-3">{p.unallocated > 0 ? <div className="space-y-1"><div>{fmtMoney(p.unallocated)}</div>{canRecord && <AllocateForm paymentId={p.id} max={p.unallocated} invoices={invOpts.filter((i) => i.client_id === p.client_id)} />}</div> : "—"}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
