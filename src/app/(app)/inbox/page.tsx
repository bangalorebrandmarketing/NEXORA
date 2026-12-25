import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listConversations } from "@/server/integrations/inbox";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";

export const metadata = { title: "WhatsApp inbox" };
const VIEWS = [["all", "All"], ["unread", "Unread"], ["unreviewed", "Unreviewed"], ["mine", "Assigned to me"]] as const;

export default async function InboxPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const ctx = await requireStaffPage("messaging.read");
  const sp = await searchParams;
  const view = (VIEWS.find(([v]) => v === sp.view)?.[0] ?? "all") as (typeof VIEWS)[number][0];
  const rows = await listConversations(ctx, { view });
  return (
    <>
      <PageHeader title="WhatsApp inbox" description="Messages received through the official WhatsApp Business Platform. Review each sender, then link or create a lead." />
      <nav className="mb-3 flex flex-wrap gap-2" aria-label="Inbox views">
        {VIEWS.map(([v, l]) => (
          <Link key={v} href={v === "all" ? "/inbox" : `/inbox?view=${v}`} className={`rounded-full px-3 py-1 text-sm ${v === view ? "bg-ink text-white" : "bg-white border border-line"}`}>{l}</Link>
        ))}
      </nav>
      <Card className="p-0">
        {rows.length === 0 ? <div className="p-4"><Empty title="No conversations">New WhatsApp messages appear here once the WhatsApp connection is set up.</Empty></div> : (
          <ul className="divide-y divide-line">{rows.map((r) => (
            <li key={r.id}>
              <Link href={`/inbox/${r.id}`} className="flex items-start justify-between gap-3 p-3 hover:bg-blush">
                <div className="min-w-0">
                  <p className={`truncate ${r.unread_count ? "font-semibold" : ""}`}>{r.contact.profile_name ?? r.contact.username ?? r.contact.phone_e164 ?? "WhatsApp user"}</p>
                  <p className="truncate text-sm text-muted">{r.last_message_preview ?? ""}</p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1 text-xs">
                  <span className="text-muted">{fmtDateTime(r.last_message_at)}</span>
                  <span className="flex gap-1">
                    {r.unread_count > 0 && <Badge tone="info">{r.unread_count} new</Badge>}
                    {r.contact.classification === "unreviewed" && <Badge tone="warn">Unreviewed</Badge>}
                    {r.contact.lead_id && <Badge tone="good">Lead</Badge>}
                    {r.contact.opted_out && <Badge tone="bad">Opted out</Badge>}
                  </span>
                </div>
              </Link>
            </li>
          ))}</ul>
        )}
      </Card>
    </>
  );
}
