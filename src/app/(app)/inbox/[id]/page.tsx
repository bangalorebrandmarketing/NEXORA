import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getConversation } from "@/server/integrations/inbox";
import { AppError } from "@/lib/result";
import { unwrap } from "@/server/context";
import { Badge, Card, LinkButton, PageHeader } from "@/components/ui";
import { ContactControls, MarkReadOnOpen } from "@/components/integrations/inbox-actions";
import { fmtDateTime } from "@/lib/format";
import { WhatsAppReplyForm } from "@/components/comms/comms-forms";
import { telHref } from "@/lib/phone";

export const metadata = { title: "Conversation" };

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("messaging.read");
  const { id } = await params;
  let data;
  try {
    data = await getConversation(ctx, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const { conv, messages, matches } = data;
  const perms = ctx.user.permissions;
  const canManage = perms.has("messaging.manage");
  const staff = canManage
    ? (unwrap(await ctx.supabase.from("profiles").select("id,full_name").eq("user_type", "staff").eq("status", "active").order("full_name")) as { id: string; full_name: string | null }[])
    : [];
  const lastInbound = messages.filter((m) => m.direction === "inbound").at(-1)?.sent_at;
  // eslint-disable-next-line react-hooks/purity -- server component: evaluated once per request
  const windowOpen = !!lastInbound && Date.now() - Date.parse(lastInbound) < 24 * 3600e3;
  const name = conv.contact.profile_name ?? conv.contact.username ?? conv.contact.phone_e164 ?? "WhatsApp user";
  return (
    <>
      <MarkReadOnOpen id={conv.id} unread={conv.unread_count} canManage={canManage} />
      <PageHeader title={name} description={conv.contact.phone_e164 ?? (conv.contact.username ? `@${conv.contact.username} (no phone shared)` : undefined)}
        actions={<>{conv.contact.phone_e164 && <LinkButton href={telHref(conv.contact.phone_e164)}>Call</LinkButton>}<LinkButton href="/inbox">Back</LinkButton></>} />
      <div className="grid gap-4 lg:grid-cols-[1fr_320px]">
        <Card>
          <ol className="space-y-3" aria-label="Messages">
            {messages.map((m) => (
              <li key={m.id} className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${m.direction === "inbound" ? "bg-blush" : "ml-auto bg-ink text-white"}`}>
                {m.referral && <p className="mb-1 text-xs opacity-75">From ad: {String(m.referral.headline ?? m.referral.source_id ?? "Click-to-WhatsApp")}</p>}
                {m.body ? <p className="whitespace-pre-wrap break-words">{m.body}</p> : <p className="italic opacity-75">[{m.message_type}{m.media ? ": file not downloaded yet" : ""}]</p>}
                <p className="mt-1 text-right text-[11px] opacity-60">{fmtDateTime(m.sent_at)}{m.direction === "outbound" ? ` · ${m.status}` : ""}</p>
              </li>
            ))}
          </ol>
          <div className="mt-4 border-t border-line pt-3">
            {conv.contact.opted_out ? <p className="text-xs text-muted">This contact opted out. No messages can be sent.</p>
              : perms.has("comms.draft") ? <WhatsAppReplyForm conversationId={conv.id} windowOpen={windowOpen} />
              : <p className="text-xs text-muted">Replies are drafted by staff with messaging rights and approved before sending.</p>}
          </div>
        </Card>
        <Card>
          <div className="mb-3 flex flex-wrap gap-1">
            {conv.contact.opted_out && <Badge tone="bad">Opted out</Badge>}
            {conv.contact.classification === "unreviewed" && <Badge tone="warn">Needs review</Badge>}
          </div>
          {canManage ? (
            <ContactControls conversationId={conv.id} contactId={conv.contact.id} classification={conv.contact.classification}
              optedOut={conv.contact.opted_out} assignedTo={conv.assigned_to} staff={staff} leadId={conv.contact.lead_id}
              profileName={conv.contact.profile_name} matches={matches} canCreateLead={perms.has("leads.write")} />
          ) : (
            <p className="text-sm text-muted">Classification: {conv.contact.classification}</p>
          )}
        </Card>
      </div>
    </>
  );
}
