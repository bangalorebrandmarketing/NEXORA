import { requireStaffPage } from "@/server/auth/session";
import { unpaidContractorHours } from "@/server/finance/finance";
import { Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney } from "@/lib/format";
import { PayContractorForm } from "@/components/finance/finance-forms";
import { FinanceNav } from "../finance-nav";

export const metadata = { title: "Contractor payouts" };

export default async function PayoutsPage() {
  const ctx = await requireStaffPage("people.costs");
  const rows = await unpaidContractorHours(ctx);
  const byPerson = new Map<string, typeof rows>();
  for (const r of rows) byPerson.set(r.manpower_id, [...(byPerson.get(r.manpower_id) ?? []), r]);
  const canPay = ctx.user.permissions.has("finance.write");
  return (
    <>
      <PageHeader title="Contractor payouts" description="Approved payable hours waiting to be paid. Payable hours are separate from delivery hours and were set when the timesheet was approved." />
      <FinanceNav active="/finance/payouts" permissions={ctx.user.permissions} />
      <div className="space-y-4">
        {byPerson.size === 0 && <Card><Empty title="No unpaid contractor hours." /></Card>}
        {[...byPerson.entries()].map(([m, list]) => (
          <Card key={m} className="space-y-2" data-testid="payout-person">
            <h2 className="font-display text-lg font-semibold">{list[0].manpower?.full_name}</h2>
            {canPay ? <PayContractorForm manpowerId={m} rows={list.map((r) => ({ id: r.id, amount: r.amount === null ? null : Number(r.amount), label: `${fmtDate(r.work_date)} · ${Number(r.hours)} h × ${r.rate ? fmtMoney(r.rate) : "no agreed rate"} = ${r.amount ? fmtMoney(r.amount) : "—"}` }))} />
              : <ul className="text-sm">{list.map((r) => <li key={r.id}>{fmtDate(r.work_date)} · {Number(r.hours)} h · {r.amount ? fmtMoney(r.amount) : "no agreed rate"}</li>)}</ul>}
          </Card>
        ))}
      </div>
    </>
  );
}
