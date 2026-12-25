import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listOpportunities } from "@/server/sales/sales";
import { STAGES } from "@/server/sales/schemas";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney } from "@/lib/format";

export const metadata = { title: "Opportunities" };

export default async function SalesPage() {
  const ctx = await requireStaffPage("sales.read");
  const rows = await listOpportunities(ctx);
  const byStage = Object.fromEntries(STAGES.map((s) => [s, rows.filter((r) => r.stage === s)]));
  return (
    <>
      <PageHeader title="Opportunities" description="Qualified leads moving through discovery, research, BRD and proposal. Open one from a qualified lead." />
      <div className="mb-4 flex flex-wrap gap-2">
        {STAGES.map((s) => <Badge key={s} tone={s === "won" ? "good" : s === "lost" ? "bad" : "neutral"}>{s}: {byStage[s].length}</Badge>)}
      </div>
      {rows.length === 0 ? (
        <Empty title="No opportunities yet">Qualify a lead, then use “Open opportunity” on its page.</Empty>
      ) : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-blush text-left"><tr><th className="p-3">Opportunity</th><th className="p-3">Client</th><th className="p-3">Stage</th><th className="p-3">Estimate</th><th className="p-3">Owner</th><th className="p-3">Updated</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} className="border-t border-line">
                  <td className="p-3"><Link className="font-medium underline" href={`/sales/${r.id}`}>{r.title}</Link></td>
                  <td className="p-3">{r.lead?.company_name ?? r.lead?.contact_name ?? "—"}</td>
                  <td className="p-3"><Badge>{r.stage}</Badge></td>
                  <td className="p-3">{fmtMoney(r.estimated_value, r.currency)}</td>
                  <td className="p-3">{r.owner?.full_name ?? "—"}</td>
                  <td className="p-3">{fmtDate(r.updated_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
    </>
  );
}
