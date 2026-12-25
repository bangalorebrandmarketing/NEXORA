import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listEngagements } from "@/server/engagements/engagements";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, humanize } from "@/lib/format";

export const metadata = { title: "Engagements" };
const statusTone = (s: string) => (s === "active" ? "good" : s === "paused" ? "warn" : s === "terminated" || s === "expired" ? "bad" : s === "draft" ? "neutral" : "info") as "good" | "warn" | "bad" | "neutral" | "info";

export default async function EngagementsPage() {
  const ctx = await requireStaffPage("engagements.read");
  const rows = await listEngagements(ctx);
  return (
    <>
      <PageHeader title="Engagements" description="One-time projects and retainers. Start one from a client’s page." />
      {rows.length === 0 ? <Empty title="No engagements yet">Open a client and create the engagement from its signed agreement.</Empty> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-blush text-left"><tr><th className="p-3">Engagement</th><th className="p-3">Client</th><th className="p-3">Type</th><th className="p-3">Status</th><th className="p-3">Term</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className="p-3"><Link className="font-medium underline" href={`/engagements/${r.id}`}>{r.title}</Link></td>
                <td className="p-3">{r.clients?.display_name ?? "—"}</td>
                <td className="p-3">{r.type === "retainer" ? "Retainer" : "One-time"}</td>
                <td className="p-3"><Badge tone={statusTone(r.status)}>{humanize(r.status)}</Badge></td>
                <td className="p-3">{fmtDate(r.start_date)} – {fmtDate(r.revised_end_date ?? r.original_end_date)}</td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
      )}
    </>
  );
}
