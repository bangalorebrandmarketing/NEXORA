import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listEstimates } from "@/server/estimator/estimator";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney } from "@/lib/format";
import { NewEstimateForm } from "@/components/estimator/estimate-forms";

export const metadata = { title: "Estimates" };
const TONE: Record<string, "neutral" | "good" | "info" | "warn"> = { draft: "neutral", shared: "info", converted: "good", archived: "warn" };

export default async function EstimatesPage({ searchParams }: { searchParams: Promise<{ lead?: string; for?: string }> }) {
  const ctx = await requireStaffPage("sales.read");
  const sp = await searchParams;
  const list = await listEstimates(ctx);
  const write = ctx.user.permissions.has("sales.write");
  const leadId = sp.lead && /^[0-9a-f-]{36}$/.test(sp.lead) ? sp.lead : undefined;
  return (
    <>
      <PageHeader title="Estimates" description="Size a job in front of the client: pick services, answer the sizing questions, add extras, and see hours and fees with tax. Copy a final estimate into a quotation for approval." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="lg:col-span-2">
          {list.length === 0 ? <Empty title="No estimates yet">Start one on the right.</Empty> : (
            <Card className="overflow-x-auto p-0">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="bg-blush text-left text-xs text-muted"><tr><th className="p-2">Estimate</th><th>Prepared for</th><th className="text-right">One-time</th><th className="text-right">Monthly</th><th className="text-right">Hours</th><th className="p-2">Status</th></tr></thead>
                <tbody>
                  {list.map((e) => (
                    <tr key={e.id} className="border-t border-line" data-testid="estimate-row">
                      <td className="whitespace-nowrap p-2"><Link className="font-medium underline" href={`/estimates/${e.id}`}>{e.number}</Link><div className="text-xs text-muted">{e.title} · {fmtDate(e.created_at)}</div></td>
                      <td>{e.prepared_for}</td>
                      <td className="whitespace-nowrap text-right">{fmtMoney(e.one_time_total)}</td>
                      <td className="whitespace-nowrap text-right">{Number(e.monthly_total) > 0 ? `${fmtMoney(e.monthly_total)}/mo` : "–"}</td>
                      <td className="whitespace-nowrap text-right">{Number(e.one_time_hours)} h{Number(e.monthly_hours) > 0 ? ` + ${Number(e.monthly_hours)} h/mo` : ""}</td>
                      <td className="p-2"><Badge tone={TONE[e.status] ?? "neutral"}>{e.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}
        </div>
        {write && <Card className="space-y-2"><h2 className="font-display text-base font-semibold">New estimate</h2><NewEstimateForm leadId={leadId} defaultFor={sp.for?.slice(0, 200)} /></Card>}
      </div>
    </>
  );
}
