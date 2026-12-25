import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { financeOverview, listInvoices } from "@/server/finance/finance";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney, humanize } from "@/lib/format";
import { FinanceNav, invoiceTone } from "./finance-nav";

export const metadata = { title: "Finance" };

const FILTERS = [["", "All"], ["draft", "Drafts"], ["open", "Open"], ["overdue", "Overdue"], ["paid", "Paid"], ["void", "Void"]] as const;

export default async function FinancePage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requireStaffPage("finance.read");
  const { status } = await searchParams;
  const [o, invoices] = await Promise.all([financeOverview(ctx), listInvoices(ctx, { status })]);
  const today = new Date().toISOString().slice(0, 10);
  const stats: [string, string][] = [
    ["Outstanding", fmtMoney(o.outstanding)], ["Overdue", `${fmtMoney(o.overdue)} (${o.overdueCount})`], ["Received this month", fmtMoney(o.receivedThisMonth)],
    ["Direct cost this month", fmtMoney(o.directCostThisMonth)], ["Overhead this month", fmtMoney(o.overheadThisMonth)],
  ];
  return (
    <>
      <PageHeader title="Finance" description="Invoices are drafted from accepted quotations or retainer periods, issued by a person, and never edited after issue. Money is marked received only from payment evidence." />
      <FinanceNav active="/finance" permissions={ctx.user.permissions} />
      <div className="mb-4 grid gap-3 sm:grid-cols-5">{stats.map(([k, v]) => <Card key={k} className="p-3"><div className="text-xs text-muted">{k}</div><div className="font-display text-lg font-semibold">{v}</div></Card>)}</div>
      <div className="mb-3 flex flex-wrap gap-2 text-sm">{FILTERS.map(([k, l]) => <Link key={k} href={k ? `/finance?status=${k}` : "/finance"} className={`rounded-full border px-3 py-1 ${(status ?? "") === k ? "border-ink bg-ink text-white" : "border-line bg-white"}`}>{l}</Link>)}</div>
      <Card className="overflow-x-auto p-0">
        {invoices.length === 0 ? <div className="p-4"><Empty title="No invoices here.">Draft one from an engagement page.</Empty></div> : (
          <table className="w-full text-sm">
            <thead className="bg-blush text-left"><tr><th className="p-3">Invoice</th><th className="p-3">Client</th><th className="p-3">Date</th><th className="p-3">Due</th><th className="p-3 text-right">Total</th><th className="p-3 text-right">Balance</th><th className="p-3">Status</th></tr></thead>
            <tbody>{invoices.map((i) => (
              <tr key={i.id} className="border-t border-line" data-testid="invoice-row">
                <td className="p-3"><Link className="font-medium underline" href={`/finance/invoices/${i.id}`}>{i.number ?? "Draft"}</Link></td>
                <td className="p-3">{i.clients?.display_name}</td>
                <td className="p-3">{fmtDate(i.issue_date)}</td>
                <td className="p-3">{fmtDate(i.due_date)}{i.due_date && i.due_date < today && ["issued", "partially_paid"].includes(i.status) && <> <Badge tone="bad">overdue</Badge></>}</td>
                <td className="p-3 text-right">{fmtMoney(i.total)}</td>
                <td className="p-3 text-right">{i.status === "draft" || i.status === "void" ? "—" : fmtMoney(i.balance)}</td>
                <td className="p-3"><Badge tone={invoiceTone(i.status)}>{humanize(i.status)}</Badge></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
