import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listClients } from "@/server/clients/clients";
import { ENTITY_LABELS } from "@/server/clients/schemas";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate } from "@/lib/format";

export const metadata = { title: "Clients" };

export default async function ClientsPage() {
  const ctx = await requireStaffPage("clients.read_assigned");
  const rows = await listClients(ctx);
  return (
    <>
      <PageHeader title="Clients" description="Clients appear here once an accepted quotation is converted." />
      {rows.length === 0 ? <Empty title="No clients yet">Convert an accepted quotation to create the first client.</Empty> : (
        <Card className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="bg-blush text-left"><tr><th className="p-3">Client</th><th className="p-3">Status</th><th className="p-3">Entity</th><th className="p-3">Account manager</th><th className="p-3">Since</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id} className="border-t border-line">
                <td className="p-3"><Link className="font-medium underline" href={`/clients/${r.id}`}>{r.display_name}</Link>{r.legal_name && <div className="text-xs text-muted">{r.legal_name}</div>}</td>
                <td className="p-3"><Badge tone={r.status === "active" ? "good" : r.status === "onboarding" ? "info" : "neutral"}>{r.status}</Badge></td>
                <td className="p-3">{r.entity_type ? ENTITY_LABELS[r.entity_type as keyof typeof ENTITY_LABELS] : "—"}</td>
                <td className="p-3">{r.account_manager ?? "—"}</td>
                <td className="p-3">{fmtDate(r.created_at)}</td>
              </tr>
            ))}</tbody>
          </table>
        </Card>
      )}
    </>
  );
}
