import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listDrafts, senderStatus } from "@/server/comms/comms";
import { PURPOSE_LABELS } from "@/server/comms/schemas";
import { Alert, Badge, Card, Empty, LinkButton, PageHeader } from "@/components/ui";
import { fmtDateTime, humanize } from "@/lib/format";
import { draftTone } from "./tone";

export const metadata = { title: "Messages" };

const FILTERS = [["open", "Open"], ["pending_approval", "Waiting for approval"], ["approved", "Approved"], ["sent", "Sent"], ["failed", "Failed"], ["", "All"]] as const;

export default async function CommunicationsPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requireStaffPage("comms.draft");
  const { status = "open" } = await searchParams;
  const drafts = await listDrafts(ctx, { status: status || undefined });
  const s = senderStatus();
  return (
    <>
      <PageHeader title="Messages" description="Every client email and WhatsApp reply is drafted here, approved by an authorised person, and only then sent. Changing anything after approval needs approval again."
        actions={<LinkButton href="/communications/new" variant="primary">New email</LinkButton>} />
      {s.gmail.length > 0 && <div className="mb-3"><Alert tone="warn">Gmail sending is awaiting credentials ({s.gmail.join(", ")}). Drafts and approvals work; nothing can be sent until the server is configured.</Alert></div>}
      <div className="mb-3 flex flex-wrap gap-2 text-sm">{FILTERS.map(([k, l]) => <Link key={k} href={`/communications?status=${k}`} className={`rounded-full border px-3 py-1 ${status === k ? "border-ink bg-ink text-white" : "border-line bg-white"}`}>{l}</Link>)}</div>
      <Card className="overflow-x-auto p-0">
        {drafts.length === 0 ? <div className="p-4"><Empty title="No messages here." /></div> : (
          <table className="w-full text-sm">
            <thead className="bg-blush text-left"><tr><th className="p-3">Message</th><th className="p-3">To</th><th className="p-3">Client</th><th className="p-3">Updated</th><th className="p-3">Status</th></tr></thead>
            <tbody>{drafts.map((d) => (
              <tr key={d.id} className="border-t border-line" data-testid="draft-row">
                <td className="p-3"><Link className="font-medium underline" href={`/communications/${d.id}`}>{d.channel === "email" ? d.subject : `WhatsApp: ${d.body.slice(0, 60)}`}</Link>{d.purpose && <div className="text-xs text-muted">{PURPOSE_LABELS[d.purpose]}</div>}</td>
                <td className="p-3">{d.channel === "email" ? d.to_addresses.join(", ") : <Badge>WhatsApp</Badge>}</td>
                <td className="p-3">{d.clients?.display_name ?? "—"}</td>
                <td className="p-3">{fmtDateTime(d.updated_at)}</td>
                <td className="p-3"><Badge tone={draftTone(d.status)}>{humanize(d.status)}</Badge></td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
