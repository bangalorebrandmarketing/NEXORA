import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getEngagement, type DeliverableRow } from "@/server/engagements/engagements";
import { DELIVERABLE_FLOW, UNUSED_LABELS } from "@/server/engagements/schemas";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDate, fmtDateTime, humanize } from "@/lib/format";
import { SmallAction } from "@/components/sales/sales-forms";
import * as A from "../actions";
import { AmendmentForm, CommitmentForm, DelayForm, DeliverableForm, MarkSignedForm, PaymentConditionForm, StaffDecisionForm } from "@/components/engagements/engagement-forms";

export const metadata = { title: "Engagement" };
const tone = (s: string) => (["approved", "delivered", "closed"].includes(s) ? "good" : s === "awaiting_client" ? "warn" : s === "revision" ? "bad" : ["expired", "cancelled", "carried_forward"].includes(s) ? "neutral" : "info") as "good" | "warn" | "bad" | "neutral" | "info";
const OPEN = ["planned", "production", "internal_qa", "revision", "submitted", "awaiting_client", "approved", "publishing"];

export default async function EngagementPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("engagements.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try { data = await getEngagement(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { engagement: e, client, commitments, periods, deliverables, delays, amendments, signedAgreements } = data;
  const perms = ctx.user.permissions;
  const write = perms.has("engagements.write");
  const approve = perms.has("engagements.approve");
  const editable = ["draft", "commercial_review"].includes(e.status);
  const live = ["active", "paused"].includes(e.status);
  const working = e.status === "active"; // paused work shows, but nothing moves until resumed
  const amendOptions = e.status === "active" ? ["pause", "date_change", "termination", ...(e.type === "retainer" ? ["renewal"] : [])]
    : e.status === "paused" ? ["resume", "date_change", "termination"] : ["expired", "completed"].includes(e.status) && e.type === "retainer" ? ["renewal"] : [];

  const Item = ({ d }: { d: DeliverableRow }) => (
    <li className="rounded-md border border-line p-3" data-testid="deliverable">
      <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{d.title}</span><Badge tone={tone(d.status)}>{humanize(d.status)}</Badge>{d.revision_count > 0 && <Badge>revisions {d.revision_count}</Badge>}</div>
      <p className="text-xs text-muted">
        Due {fmtDate(d.original_due_date)}{d.revised_due_date && <> · revised to {fmtDate(d.revised_due_date)}</>}
        {d.client_decision_due && d.status === "awaiting_client" && <> · client decision due {fmtDate(d.client_decision_due)}</>}
        {d.delivered_at && <> · delivered {fmtDateTime(d.delivered_at)}</>}
      </p>
      {d.last_client_note && <p className="text-xs">Client: {d.last_client_note}</p>}
      {write && working && (
        <div className="mt-2 flex flex-wrap gap-2">
          {(DELIVERABLE_FLOW[d.status] ?? []).map((t) => <SmallAction key={t.to} label={t.label} action={A.moveDeliverableAction.bind(null, { id: d.id, engagement_id: e.id, to: t.to })} />)}
        </div>
      )}
      {write && working && d.status === "awaiting_client" && <div className="mt-2"><StaffDecisionForm id={d.id} engagementId={e.id} /></div>}
      {approve && e.unused_policy === "require_approval" && OPEN.includes(d.status) && periods.find((p) => p.id === d.period_id && p.status === "active") && (
        <div className="mt-2 flex gap-2 text-xs">
          <SmallAction label="Carry forward" action={A.resolveUnusedAction.bind(null, { id: d.id, engagement_id: e.id, action: "carry_forward" })} confirm="Move this item to the next period?" />
          <SmallAction label="Expire" variant="ghost" action={A.resolveUnusedAction.bind(null, { id: d.id, engagement_id: e.id, action: "expire" })} confirm="Expire this item? It will not be delivered." />
        </div>
      )}
    </li>
  );

  return (
    <>
      <PageHeader title={e.title} description={`${e.type === "retainer" ? "Retainer" : "One-time project"} for ${client.display_name}`} />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <Badge tone={e.status === "active" ? "good" : e.status === "paused" ? "warn" : "info"}>{humanize(e.status)}</Badge>
        <Link className="underline" href={`/clients/${client.id}`}>{client.display_name}</Link>
        <span>{fmtDate(e.start_date)} – {fmtDate(e.original_end_date)}{e.revised_end_date && <> (revised to {fmtDate(e.revised_end_date)})</>}</span>
      </div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {e.type === "retainer" && (
            <Card className="space-y-3">
              <h2 className="font-display text-lg font-semibold">Per-period commitments</h2>
              <ul className="space-y-1 text-sm">
                {commitments.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-center gap-2"><span className="font-medium">{c.quantity} × {c.name}</span><Badge>{humanize(c.kind)}</Badge><span className="text-xs text-muted">{c.due_anchor === "spread" ? "spread across the period" : `${c.due_offset_days} days after period ${c.due_anchor === "period_start" ? "start" : "end"}`} · {c.review_days}-day client review</span>
                    {write && editable && <SmallAction label="Remove" variant="ghost" action={A.removeCommitmentAction.bind(null, { id: c.id, engagement_id: e.id })} />}</li>
                ))}
                {commitments.length === 0 && <li className="text-muted">No commitments yet. Add what BBM delivers each period, exactly as agreed.</li>}
              </ul>
              {write && editable && <CommitmentForm engagementId={e.id} />}
            </Card>
          )}
          {e.type === "retainer" ? periods.map((p) => {
            const items = deliverables.filter((d) => d.period_id === p.id);
            const done = items.filter((d) => ["delivered", "closed"].includes(d.status)).length;
            return (
              <Card key={p.id} className="space-y-3" data-testid={`period-${p.seq}`}>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-semibold">Period {p.seq}: {fmtDate(p.start_date)} – {fmtDate(p.end_date)}</h2>
                  <div className="flex items-center gap-2"><Badge tone={p.status === "active" ? "good" : "neutral"}>{p.status}</Badge><span className="text-sm">{done}/{items.length} delivered</span></div>
                </div>
                {(p.status !== "planned") && <ul className="space-y-2">{items.map((d) => <Item key={d.id} d={d} />)}</ul>}
                {write && p.status === "active" && working && <SmallAction label="Close period" action={A.closePeriodAction.bind(null, { id: p.id, engagement_id: e.id })} confirm={`Close period ${p.seq}? Unfinished items follow the agreed policy: ${UNUSED_LABELS[e.unused_policy as keyof typeof UNUSED_LABELS]}.`} okMsg="Period closed." />}
              </Card>
            );
          }) : (
            <Card className="space-y-3">
              <h2 className="font-display text-lg font-semibold">Deliverables</h2>
              <ul className="space-y-2">{deliverables.map((d) => <Item key={d.id} d={d} />)}</ul>
              {deliverables.length === 0 && <p className="text-sm text-muted">No deliverables yet.</p>}
              {write && !["completed", "terminated", "expired"].includes(e.status) && <DeliverableForm engagementId={e.id} />}
            </Card>
          )}
          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">Delays</h2>
            <p className="text-xs text-muted">A late client decision is recorded automatically with a proposed new date. Accepting it revises the item’s date; the original date and the contract stay as they are.</p>
            <ul className="space-y-2 text-sm">{delays.map((r) => (
              <li key={r.id} className="rounded-md border border-line p-2" data-testid="delay">
                <div className="flex flex-wrap items-center gap-2"><Badge tone={r.status === "accepted" ? "good" : r.status === "rejected" ? "neutral" : "warn"}>{r.status}</Badge><span className="font-medium">{humanize(r.cause)}</span><span>{r.days_late} day(s)</span>{r.proposed_new_date && <span>→ proposed {fmtDate(r.proposed_new_date)}</span>}</div>
                <p className="text-xs">{r.description}</p>
                {approve && r.status === "proposed" && <div className="mt-1 flex gap-2">
                  <SmallAction label="Accept new date" action={A.decideDelayAction.bind(null, { id: r.id, engagement_id: e.id, accept: true })} />
                  <SmallAction label="Reject" variant="ghost" action={A.decideDelayAction.bind(null, { id: r.id, engagement_id: e.id, accept: false })} />
                </div>}
              </li>
            ))}{delays.length === 0 && <li className="text-muted">No delays recorded.</li>}</ul>
            {write && live && <DelayForm engagementId={e.id} deliverables={deliverables.filter((d) => OPEN.includes(d.status)).map((d) => ({ id: d.id, title: d.title }))} />}
          </Card>
        </div>
        <div className="space-y-4">
          <Card className="space-y-2 text-sm">
            <h2 className="font-display text-base font-semibold">Next step</h2>
            {e.status === "draft" && write && <SmallAction label="Send to commercial review" variant="primary" action={A.reviewStateAction.bind(null, { id: e.id, status: "commercial_review" })} />}
            {e.status === "commercial_review" && write && <>
              <div className="flex gap-2"><SmallAction label="Mark sent to client" variant="primary" action={A.reviewStateAction.bind(null, { id: e.id, status: "sent" })} /><SmallAction label="Back to draft" variant="ghost" action={A.reviewStateAction.bind(null, { id: e.id, status: "draft" })} /></div>
            </>}
            {["commercial_review", "sent"].includes(e.status) && write && (signedAgreements.length
              ? <MarkSignedForm id={e.id} agreements={signedAgreements.map((a) => ({ id: a.id, label: `${a.number ?? ""} ${a.title}` }))} />
              : <Alert tone="info">Marking it signed needs a signed agreement for this client.</Alert>)}
            {e.status === "signed" && (approve || perms.has("finance.write")) && <PaymentConditionForm id={e.id} />}
            {e.status === "signed" && !(approve || perms.has("finance.write")) && <p>Waiting for an approver or Finance to confirm the payment condition.</p>}
            {e.status === "payment_condition_met" && write && <SmallAction label={e.type === "retainer" ? "Activate and create periods" : "Activate"} variant="primary" action={A.activateAction.bind(null, { id: e.id })} />}
            {live && <p>Work is {e.status}. Changes to term, pause, renewal or termination go through an authorised amendment.</p>}
            {["completed", "terminated", "expired"].includes(e.status) && <p>This engagement is {e.status}.</p>}
          </Card>
          <Card className="space-y-1 text-sm">
            <h2 className="font-display text-base font-semibold">Terms</h2>
            {e.type === "retainer" && <>
              <p><span className="text-muted">Periods:</span> {e.period_frequency}{e.custom_period_days ? ` (${e.custom_period_days} days)` : ""}</p>
              <p><span className="text-muted">Unused items:</span> {UNUSED_LABELS[e.unused_policy as keyof typeof UNUSED_LABELS]}</p>
              {e.billing_frequency && <p><span className="text-muted">Billing:</span> {e.billing_frequency}</p>}
              {e.renewal_rule && <p><span className="text-muted">Renewal:</span> {e.renewal_rule}</p>}
            </>}
            {e.payment_condition && <p><span className="text-muted">Payment condition:</span> {e.payment_condition}</p>}
            {e.payment_condition_met_at && <p><span className="text-muted">Condition met:</span> {fmtDateTime(e.payment_condition_met_at)} · {e.payment_condition_evidence}</p>}
            {e.scope && <p className="whitespace-pre-wrap"><span className="text-muted">Scope:</span> {e.scope}</p>}
            {e.exclusions && <p className="whitespace-pre-wrap"><span className="text-muted">Exclusions:</span> {e.exclusions}</p>}
            {e.acceptance_criteria && <p className="whitespace-pre-wrap"><span className="text-muted">Acceptance:</span> {e.acceptance_criteria}</p>}
            <p className="pt-1 text-xs text-muted">Billing is tracked separately in Finance: paid does not mean delivered, and a delay does not change billing.</p>
          </Card>
          {approve && amendOptions.length > 0 && (
            <Card className="space-y-2">
              <h2 className="font-display text-base font-semibold">Amendment</h2>
              <AmendmentForm engagementId={e.id} options={amendOptions} />
            </Card>
          )}
          {amendments.length > 0 && (
            <Card className="space-y-1 text-sm">
              <h2 className="font-display text-base font-semibold">Amendment history</h2>
              <ul className="space-y-1">{amendments.map((a) => <li key={a.id}><span className="font-medium">{humanize(a.kind)}</span> from {fmtDate(a.effective_date)}{a.new_end_date && ` · new end ${fmtDate(a.new_end_date)}`}<div className="text-xs text-muted">{a.reason}{a.evidence && ` · ${a.evidence}`}</div></li>)}</ul>
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
