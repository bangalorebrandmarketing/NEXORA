import { requireStaffPage } from "@/server/auth/session";
import { listTools } from "@/server/finance/finance";
import { listEngagements } from "@/server/engagements/engagements";
import { can } from "@/server/context";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney } from "@/lib/format";
import { SmallAction } from "@/components/sales/sales-forms";
import { ToolAllocationForm, ToolForm } from "@/components/finance/finance-forms";
import * as A from "../actions";
import { FinanceNav } from "../finance-nav";

export const metadata = { title: "Tools & subscriptions" };

export default async function ToolsPage() {
  const ctx = await requireStaffPage();
  const [tools, engagements] = await Promise.all([listTools(ctx), can(ctx, "engagements.read") ? listEngagements(ctx) : Promise.resolve([])]);
  const manage = ctx.user.permissions.has("tools.manage");
  const active = engagements.filter((g) => g.status === "active").map((g) => ({ id: g.id, label: g.title }));
  return (
    <>
      <PageHeader title="Tools & subscriptions" description="Software BBM pays for, renewal dates and seats. Usage is entered by hand until a vendor offers a verified usage API." />
      <FinanceNav active="/finance/tools" permissions={ctx.user.permissions} />
      <div className="space-y-4">
        <Card className="overflow-x-auto p-0">
          {tools.length === 0 ? <div className="p-4"><Empty title="No subscriptions recorded yet." /></div> : (
            <table className="w-full text-sm">
              <thead className="bg-blush text-left"><tr><th className="p-3">Tool</th><th className="p-3">Monthly cost</th><th className="p-3">Renews</th><th className="p-3">Seats / users</th><th className="p-3">Charged to engagements</th><th className="p-3" /></tr></thead>
              <tbody>{tools.map((t) => (
                <tr key={t.id} className="border-t border-line align-top" data-testid="tool-row">
                  <td className="p-3 font-medium">{t.vendor}{t.plan && <div className="text-xs text-muted">{t.plan} · {t.billing_cycle}</div>}{t.status === "cancelled" && <Badge tone="bad">cancelled</Badge>}</td>
                  <td className="p-3">{t.monthly_cost ? fmtMoney(t.monthly_cost) : "—"}</td>
                  <td className="p-3">{fmtDate(t.renewal_date) || "—"}</td>
                  <td className="p-3">{t.seats ?? "—"}{t.users && <div className="text-xs text-muted">{t.users}</div>}{t.limits && <div className="text-xs text-muted">Limits: {t.limits}</div>}</td>
                  <td className="p-3"><ul className="text-xs">{t.tool_allocations.map((a) => <li key={a.engagement_id}>{a.engagements?.title}: {Number(a.share_percent)}%</li>)}</ul>{manage && t.status === "active" && <ToolAllocationForm subscriptionId={t.id} engagements={active} />}</td>
                  <td className="p-3">{manage && <SmallAction label={t.status === "active" ? "Mark cancelled" : "Reactivate"} variant="ghost" action={A.setToolStatusAction.bind(null, { id: t.id, status: t.status === "active" ? "cancelled" : "active" })} />}</td>
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
        {manage && <Card className="space-y-3"><h2 className="font-display text-lg font-semibold">Add subscription</h2><ToolForm /></Card>}
      </div>
    </>
  );
}
