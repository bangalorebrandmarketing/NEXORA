import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getEngagement, type DeliverableRow } from "@/server/engagements/engagements";
import { DELIVERABLE_FLOW, UNUSED_LABELS } from "@/server/engagements/schemas";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtMoney, humanize } from "@/lib/format";
import { SmallAction } from "@/components/sales/sales-forms";
import * as A from "../actions";
import { costSummary, engagementTasks, listManpower } from "@/server/delivery/delivery";
import { listServices } from "@/server/sales/sales";
import { engagementFinance, listInvoices } from "@/server/finance/finance";
import { InvoiceDraftForm } from "@/components/finance/finance-forms";
import { AiPanel } from "@/components/ai/ai-panel";
import { aiSettings, recentAi } from "@/server/ai/ai";
import { DependencyForm, GenerateTasksForm, ManagerForm, TaskEdit, TaskForm, TaskStatusControl } from "@/components/delivery/delivery-forms";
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
  const taskWrite = perms.has("tasks.write");
  const [{ tasks, deps }, team, cost, services, fin, invoices] = await Promise.all([
    perms.has("tasks.read_all") || taskWrite ? engagementTasks(ctx, e.id) : Promise.resolve({ tasks: [], deps: [] }),
    taskWrite || write ? listManpower(ctx) : Promise.resolve([]),
    costSummary(ctx, e.id),
    write && e.type === "retainer" && perms.has("services.read") ? listServices(ctx) : Promise.resolve([]),
    engagementFinance(ctx, e.id),
    perms.has("finance.read") ? listInvoices(ctx, { engagementId: e.id }) : Promise.resolve([]),
  ]);
  const canAi = perms.has("ai.use") && (perms.has("tasks.read_all") || taskWrite);
  const [ai, aiHistory] = canAi ? await Promise.all([aiSettings(ctx), recentAi(ctx, "engagement", e.id, 3)]) : [null, []];
  const billedPeriods = new Set(invoices.filter((i) => i.status !== "void").map((i) => i.period_id));
  const people = team.filter((m) => m.status === "active").map((m) => ({ id: m.id, label: m.full_name }));
  const managers = team.filter((m) => m.profile_id && m.status === "active").map((m) => ({ id: m.profile_id as string, label: m.full_name }));
  const taskTitle = new Map(tasks.map((t) => [t.id, t.title]));
  const signedOrLater = ["signed", "payment_condition_met", "active", "paused"].includes(e.status);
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
              {write && editable && <CommitmentForm engagementId={e.id} services={services.map((x) => ({ id: x.id, label: x.name }))} />}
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
          {(perms.has("tasks.read_all") || taskWrite) && signedOrLater && (
            <Card className="space-y-3" data-testid="tasks-card">
              <h2 className="font-display text-lg font-semibold">Tasks</h2>
              {taskWrite && <GenerateTasksForm engagementId={e.id} periods={e.type === "retainer" ? periods.filter((p) => p.status !== "closed").map((p) => ({ id: p.id, label: `Period ${p.seq}` })) : undefined} />}
              <ul className="space-y-2">{tasks.map((t) => {
                const after = deps.filter((d) => d.task_id === t.id);
                return (
                  <li key={t.id} className="rounded-md border border-line p-3 text-sm" data-testid="task" data-task={t.title}>
                    <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{t.title}</span><Badge tone={t.status === "done" ? "good" : t.status === "blocked" ? "bad" : t.status === "in_progress" ? "info" : "neutral"}>{humanize(t.status)}</Badge>{t.role_label && <Badge>{t.role_label}</Badge>}
                      <span className="text-xs text-muted">{Number(t.actual_hours)} of {Number(t.planned_hours)} h{t.due_date && ` · due ${fmtDate(t.due_date)}`}{t.assignee_id ? ` · ${people.find((p) => p.id === t.assignee_id)?.label ?? "assigned"}` : " · unassigned"}</span></div>
                    {t.blocked_reason && <p className="text-xs text-brand-pink">Blocked: {t.blocked_reason}</p>}
                    {after.length > 0 && <p className="text-xs text-muted">After: {after.map((d) => taskTitle.get(d.depends_on_id)).join(", ")}</p>}
                    {taskWrite && (
                      <div className="mt-2 space-y-2">
                        <TaskEdit id={t.id} engagementId={e.id} assignee={t.assignee_id} due={t.due_date} hours={String(Number(t.planned_hours))} people={people} />
                        <TaskStatusControl id={t.id} status={t.status} team />
                        {!["done", "cancelled"].includes(t.status) && <DependencyForm engagementId={e.id} taskId={t.id} options={tasks.filter((o) => o.id !== t.id && !after.some((d) => d.depends_on_id === o.id)).map((o) => ({ id: o.id, label: o.title }))} />}
                      </div>
                    )}
                  </li>
                );
              })}{tasks.length === 0 && <li className="text-sm text-muted">No tasks yet.</li>}</ul>
              {taskWrite && <details className="rounded-md border border-line p-3"><summary className="cursor-pointer text-sm font-medium">Add a task</summary><div className="mt-3"><TaskForm engagementId={e.id} people={people} deliverables={deliverables.filter((d) => OPEN.includes(d.status)).map((d) => ({ id: d.id, label: d.title }))} /></div></details>}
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
          {write && (
            <Card className="space-y-2 text-sm">
              <h2 className="font-display text-base font-semibold">Team</h2>
              <ManagerForm engagementId={e.id} current={e.manager_id} people={managers} />
              <p className="text-xs text-muted">The project manager sees this client and approves the team’s time on it.</p>
            </Card>
          )}
          {cost && (
            <Card className="space-y-1 text-sm" data-testid="internal-cost">
              <h2 className="font-display text-base font-semibold">Internal cost (restricted)</h2>
              <p>Planned {cost.planned_hours} h · approved {cost.approved_hours} h</p>
              <p className="font-medium">Cost to date {fmtMoney(cost.cost)}</p>
              <ul className="text-xs text-muted">{cost.people.map((p) => <li key={p.name}>{p.name}: {p.hours} h × {p.rate === null ? "rate missing" : fmtMoney(p.rate)}</li>)}</ul>
              {cost.missing_rates.length > 0 && <p className="text-xs text-brand-pink">Cost rate missing for {cost.missing_rates.join(", ")}. Add it in People.</p>}
              <p className="text-xs text-muted">Never shown to clients.</p>
            </Card>
          )}
          {ai && signedOrLater && (
            <Card className="space-y-2">
              <h2 className="font-display text-base font-semibold">AI delivery check</h2>
              <AiPanel purposes={["engagement_health"]} entityId={e.id} path={`/engagements/${e.id}`} history={aiHistory} claudeAllowed={ai.claude_allowed} />
            </Card>
          )}
          {(fin || perms.has("finance.read")) && (
            <Card className="space-y-2 text-sm" data-testid="engagement-finance">
              <h2 className="font-display text-base font-semibold">Billing and profitability (restricted)</h2>
              {fin && <dl className="grid grid-cols-2 gap-x-3 gap-y-0.5">
                {([["Quoted", fin.quoted], ["Invoiced", fin.invoiced], ["Received", fin.received], ["Outstanding", fin.outstanding], ["Direct expenses", fin.direct_expenses], ["People cost", fin.manpower_cost], ["Contribution", fin.contribution]] as [string, number | null][]).map(([k, v]) => (
                  <div key={k} className="contents"><dt className="text-muted">{k}</dt><dd className={k === "Contribution" ? "font-semibold" : ""}>{v === null ? "—" : fmtMoney(v)}</dd></div>
                ))}
              </dl>}
              {fin && fin.tool_cost_monthly > 0 && <p className="text-xs text-muted">Shared tools add about {fmtMoney(fin.tool_cost_monthly)} a month (not in contribution).</p>}
              {fin && fin.manpower_rates_missing > 0 && <p className="text-xs text-brand-pink">People cost is incomplete: {fin.manpower_rates_missing} person(s) without a cost rate.</p>}
              <ul className="space-y-0.5">{invoices.map((i) => <li key={i.id}><Link className="underline" href={`/finance/invoices/${i.id}`}>{i.number ?? "Draft"}</Link> · {humanize(i.status)} · {fmtMoney(i.total)}</li>)}</ul>
              {perms.has("finance.write") && signedOrLater && (
                <InvoiceDraftForm engagementId={e.id} periods={e.type === "retainer" ? periods.filter((p) => !billedPeriods.has(p.id)).map((p) => ({ id: p.id, label: `Period ${p.seq}: ${fmtDate(p.start_date)} – ${fmtDate(p.end_date)}` })) : null} />
              )}
              <p className="text-xs text-muted">Billing never changes delivery status. Never shown to clients.</p>
            </Card>
          )}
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
