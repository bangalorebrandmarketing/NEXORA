import { requireStaffPage } from "@/server/auth/session";
import { listExpenses } from "@/server/finance/finance";
import { listEngagements } from "@/server/engagements/engagements";
import { can } from "@/server/context";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney, humanize } from "@/lib/format";
import { ExpenseForm } from "@/components/finance/finance-forms";
import { FinanceNav } from "../finance-nav";

export const metadata = { title: "Expenses" };

export default async function ExpensesPage() {
  const ctx = await requireStaffPage("finance.read");
  const [expenses, engagements] = await Promise.all([listExpenses(ctx), can(ctx, "engagements.read") ? listEngagements(ctx) : Promise.resolve([])]);
  return (
    <>
      <PageHeader title="Expenses" description="Vendor bills, media spend and other costs. Linked to an engagement they count as direct cost; otherwise as overhead." />
      <FinanceNav active="/finance/expenses" permissions={ctx.user.permissions} />
      <div className="space-y-4">
        {ctx.user.permissions.has("finance.write") && <Card className="space-y-3"><h2 className="font-display text-lg font-semibold">Add expense</h2><ExpenseForm engagements={engagements.map((g) => ({ id: g.id, label: `${g.title} · ${g.clients?.display_name ?? ""}` }))} /></Card>}
        <Card className="overflow-x-auto p-0">
          {expenses.length === 0 ? <div className="p-4"><Empty title="No expenses recorded yet." /></div> : (
            <table className="w-full text-sm">
              <thead className="bg-blush text-left"><tr><th className="p-3">Date</th><th className="p-3">Vendor</th><th className="p-3">Category</th><th className="p-3">Charged to</th><th className="p-3 text-right">Amount</th><th className="p-3 text-right">Tax</th></tr></thead>
              <tbody>{expenses.map((x) => (
                <tr key={x.id} className="border-t border-line" data-testid="expense-row">
                  <td className="p-3">{fmtDate(x.spent_on)}</td><td className="p-3">{x.vendor}{x.description && <div className="text-xs text-muted">{x.description}</div>}</td>
                  <td className="p-3">{humanize(x.category)}</td>
                  <td className="p-3">{x.engagements ? x.engagements.title : <Badge>overhead</Badge>}</td>
                  <td className="p-3 text-right">{fmtMoney(x.amount)}</td><td className="p-3 text-right">{fmtMoney(x.tax_amount)}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
      </div>
    </>
  );
}
