import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { attachableDocuments, getDraft, listTemplates, senderStatus } from "@/server/comms/comms";
import { listClients } from "@/server/clients/clients";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDateTime, humanize } from "@/lib/format";
import { SmallAction } from "@/components/sales/sales-forms";
import { AttachmentPicker, DecisionForm, EmailDraftForm, SendButton } from "@/components/comms/comms-forms";
import * as A from "../actions";
import { draftTone } from "../tone";

export const metadata = { title: "Message" };

export default async function DraftPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("comms.draft");
  const { id } = await params;
  let data;
  try { data = await getDraft(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { draft: d, attachments, approvals, logs, createdBy, approvedBy } = data;
  const perms = ctx.user.permissions;
  const mine = d.created_by === ctx.user.id;
  const editable = ["draft", "pending_approval", "approved", "failed"].includes(d.status) && (mine || perms.has("comms.approve"));
  const [clients, templates, docs] = d.channel === "email" && editable
    ? await Promise.all([listClients(ctx), listTemplates(ctx), attachableDocuments(ctx, d.client_id)])
    : [[], [], []];
  const s = senderStatus();
  return (
    <>
      <PageHeader title={d.channel === "email" ? d.subject ?? "Email" : "WhatsApp reply"} description={`Drafted by ${createdBy}${d.clients ? ` for ${d.clients.display_name}` : ""}`}
        actions={<Badge tone={draftTone(d.status)}>{humanize(d.status)}</Badge>} />
      <div className="grid gap-4 lg:grid-cols-[2fr_1fr]">
        <div className="space-y-4">
          {d.status === "approved" && <Alert tone="info">Approved by {approvedBy} on {fmtDateTime(d.approved_at)}. Editing anything below, including attachments, sends it back for approval.</Alert>}
          {d.status === "sent" && <Alert tone="success">Sent {fmtDateTime(d.sent_at)} via {d.provider}. Provider message id {d.provider_message_id}. The provider accepted it; delivery is not confirmed by that.</Alert>}
          {d.last_error && d.status !== "sent" && <Alert tone="warn">{d.last_error}</Alert>}
          <Card>
            {d.channel === "email" ? (
              <EmailDraftForm locked={!editable} clients={clients.map((c) => ({ id: c.id, label: c.display_name }))} templates={templates.filter((t) => t.active)}
                initial={{ id: d.id, purpose: d.purpose, client_id: d.client_id, engagement_id: d.engagement_id, to: d.to_addresses.join(", "), cc: d.cc_addresses.join(", "), bcc: d.bcc_addresses.join(", "), subject: d.subject ?? "", body: d.body }} />
            ) : (
              <div className="space-y-2"><p className="whitespace-pre-wrap text-sm" data-testid="wa-body">{d.body}</p>{d.wa_conversation_id && <Link className="text-sm underline" href={`/inbox/${d.wa_conversation_id}`}>Open conversation</Link>}</div>
            )}
          </Card>
          {d.channel === "email" && (
            <Card className="space-y-2">
              <h2 className="font-display text-lg font-semibold">Attachments</h2>
              <ul className="space-y-1 text-sm">{attachments.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center gap-2" data-testid="attachment">{a.label} <Badge>{a.kind}</Badge>{editable && <SmallAction label="Remove" variant="ghost" action={A.removeAttachmentAction.bind(null, { id: a.id, draft_id: d.id })} />}</li>
              ))}{!attachments.length && <li className="text-muted">None. Documents are attached as PDFs generated from NEXORA at send time, never from Google Drive.</li>}</ul>
              {editable && (docs.length ? <AttachmentPicker draftId={d.id} options={docs.filter((o) => !attachments.some((a) => a.kind === o.kind && a.ref_id === o.ref_id))} />
                : <p className="text-sm text-muted">{d.client_id ? "No approved quotation, agreement or issued invoice for this client yet." : "Choose a client to attach its documents."}</p>)}
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">Approval and sending</h2>
            {d.status === "draft" && (mine || perms.has("comms.approve")) && <SmallAction label="Submit for approval" variant="primary" action={A.submitDraftAction.bind(null, { id: d.id })} />}
            {d.status === "pending_approval" && (perms.has("comms.approve") ? <DecisionForm id={d.id} hash={d.content_hash} /> : <p className="text-sm text-muted">Waiting for an approver.</p>)}
            {["approved", "failed"].includes(d.status) && (perms.has("comms.send") ? <SendButton id={d.id} channel={d.channel} missing={d.channel === "email" ? s.gmail : s.whatsapp} /> : <p className="text-sm text-muted">Approved. Someone with send rights sends it.</p>)}
            {["draft", "pending_approval", "approved", "failed"].includes(d.status) && (mine || perms.has("comms.approve")) && <SmallAction label="Cancel message" variant="ghost" confirm="Cancel this message? It will not be sent." action={A.cancelDraftAction.bind(null, { id: d.id })} />}
          </Card>
          <Card className="space-y-2">
            <h2 className="font-display text-lg font-semibold">History</h2>
            <ul className="space-y-1 text-sm">
              {approvals.map((a) => <li key={a.id}>{fmtDateTime(a.decided_at)} · {a.decision} by {a.by}{a.note && `: ${a.note}`}</li>)}
              {logs.map((l) => <li key={l.id}>{fmtDateTime(l.attempted_at)} · {l.provider} {humanize(l.outcome)}{l.provider_message_id && ` (${l.provider_message_id})`}{l.error && `: ${l.error}`}</li>)}
              {!approvals.length && !logs.length && <li className="text-muted">No decisions yet.</li>}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}
