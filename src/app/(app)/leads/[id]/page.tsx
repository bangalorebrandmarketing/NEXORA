import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getLead } from "@/server/crm/leads";
import { unwrap } from "@/server/context";
import { AppError } from "@/lib/result";
import { OUTCOME_LABELS, QUALIFICATION_CRITERIA, STATUS_LABELS, type CallOutcome } from "@/server/crm/schemas";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDateTime, humanize } from "@/lib/format";
import { NewOpportunityForm } from "@/components/sales/sales-forms";
import { AiPanel } from "@/components/ai/ai-panel";
import { AttributeForm } from "@/components/referrals/referral-forms";
import { aiSettings, recentAi } from "@/server/ai/ai";
import { leadReferral } from "@/server/referrals/referrals";
import { AssignControl, CallButton, EditLeadForm, FollowupForm, FollowupRowActions, NoteForm, QualificationForm, StatusControl } from "@/components/crm/lead-actions";

export const metadata = { title: "Lead" };

export default async function LeadDetail({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("leads.read_assigned");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try {
    data = await getLead(ctx, id);
  } catch (e) {
    if (e instanceof AppError && e.code === "not_found") notFound();
    throw e;
  }
  const { lead, activities, calls, followups, reviews, duplicates } = data;
  const perms = ctx.user.permissions;
  const people = unwrap(await ctx.supabase.from("profiles").select("id,full_name,email").eq("user_type", "staff").eq("status", "active").order("full_name")) as { id: string; full_name: string; email: string }[];
  const nameOf = (uid: string | null) => (uid ? people.find((p) => p.id === uid)?.full_name || "Team member" : "—");
  const qualified = Boolean(lead.qualified_at);
  const opportunities = qualified && perms.has("sales.read")
    ? (unwrap(await ctx.supabase.from("opportunities").select("id,title,stage").eq("lead_id", lead.id).order("created_at")) as { id: string; title: string; stage: string }[])
    : [];
  const canAi = perms.has("ai.use");
  const [aiHistory, ai, referral] = await Promise.all([
    canAi ? recentAi(ctx, "lead", lead.id) : Promise.resolve([]),
    canAi ? aiSettings(ctx) : Promise.resolve(null),
    leadReferral(ctx, lead.id),
  ]);
  const title = lead.contact_name || lead.company_name || lead.phone_e164 || lead.email || "Lead";
  const mailto = lead.email
    ? `mailto:${lead.email}?subject=${encodeURIComponent("Bangalore Brand Marketing: your enquiry")}&body=${encodeURIComponent(`Hi ${lead.contact_name ?? ""},\n\n`)}`
    : null;

  return (
    <>
      <PageHeader
        title={title}
        description={[lead.contact_name && lead.company_name ? lead.company_name : null, lead.location].filter(Boolean).join(" · ") || undefined}
        actions={<>
          {perms.has("calls.write") && <CallButton leadId={lead.id} phone={lead.phone_e164 ?? lead.phone_raw} />}
          {mailto && <a href={mailto} className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">Email</a>}
        </>}
      />
      {lead.merged_into_id && <div className="mb-4"><Alert tone="warn">This lead was merged into <Link className="underline" href={`/leads/${lead.merged_into_id}`}>another lead</Link>. Its history moved there.</Alert></div>}
      {duplicates.length > 0 && perms.has("leads.merge") && <div className="mb-4"><Alert tone="warn">Possible duplicate: same {duplicates[0].match_reason.replace(/_/g, " ")} as another lead. <Link className="underline" href="/leads/duplicates">Review</Link></Alert></div>}
      {lead.phone_needs_correction && <div className="mb-4"><Alert tone="warn">The phone number needs correction (invalid or reported as wrong).</Alert></div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={qualified ? "good" : lead.status === "lost" ? "bad" : "neutral"}>{STATUS_LABELS[lead.status]}</Badge>
              <Badge>Source: {humanize(lead.original_source)}</Badge>
              <Badge tone="info">Priority {lead.priority}</Badge>
              {lead.consent_marketing && <Badge tone="good">Marketing consent</Badge>}
              {lead.tags.map((t) => <Badge key={t}>{t}</Badge>)}
            </div>
            {perms.has("leads.write") && !lead.merged_into_id && <StatusControl leadId={lead.id} status={lead.status} qualified={qualified} />}
            {perms.has("leads.write") && !lead.merged_into_id && (
              <AssignControl leadId={lead.id} ownerId={lead.owner_id} canAssign={perms.has("leads.assign")} me={ctx.user.id}
                owners={people.map((p) => ({ id: p.id, label: p.full_name || p.email }))} />
            )}
            {lead.lost_reason && <p className="text-sm"><span className="text-muted">Lost reason:</span> {lead.lost_reason}</p>}
          </Card>

          <Card>
            <div className="mb-2 flex items-center justify-between"><h2 className="font-display text-lg font-semibold">Details</h2>{perms.has("leads.write") && <EditLeadForm lead={lead} />}</div>
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
              <Item k="Phone" v={lead.phone_e164 ?? lead.phone_raw} />
              <Item k="Email" v={lead.email} />
              <Item k="Website" v={lead.website} />
              <Item k="Industry" v={lead.industry} />
              <Item k="Owner" v={lead.owner_id ? nameOf(lead.owner_id) : "Unassigned"} />
              <Item k="Captured" v={fmtDateTime(lead.captured_at)} />
              <Item k="Source detail" v={lead.source_detail} />
              <Item k="Campaign" v={[lead.campaign_name, lead.campaign_id].filter(Boolean).join(" · ") || null} />
              <Item k="Last activity" v={fmtDateTime(lead.last_activity_at)} />
              <Item k="Next follow-up" v={fmtDateTime(lead.next_followup_at)} />
            </dl>
            {lead.requirement && <p className="mt-3 whitespace-pre-wrap text-sm"><span className="text-muted">Requirement: </span>{lead.requirement}</p>}
          </Card>

          <Card>
            <h2 className="mb-2 font-display text-lg font-semibold">Call history</h2>
            {calls.length === 0 ? <p className="text-sm text-muted">No calls logged yet.</p> : (
              <ul className="divide-y divide-line text-sm">
                {calls.map((c) => (
                  <li key={c.id} className="py-2">
                    <div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{OUTCOME_LABELS[c.outcome as CallOutcome]}</span><span className="text-muted">{fmtDateTime(c.called_at)} · {nameOf(c.user_id)}</span></div>
                    {c.notes && <p className="mt-1 whitespace-pre-wrap">{c.notes}</p>}
                    {c.next_followup_at && <p className="text-xs text-muted">Next: {fmtDateTime(c.next_followup_at)}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>

          <Card>
            <h2 className="mb-2 font-display text-lg font-semibold">Timeline</h2>
            {perms.has("leads.write") && <NoteForm leadId={lead.id} />}
            <ul className="mt-3 space-y-2 text-sm">
              {activities.map((a) => (
                <li key={a.id} className="border-l-2 border-line pl-3">
                  <p className="text-xs text-muted">{fmtDateTime(a.created_at)} · {a.actor_id ? nameOf(a.actor_id) : "System"} · {humanize(a.kind)}</p>
                  <p>{describeActivity(a)}</p>
                </li>
              ))}
            </ul>
          </Card>
          {canAi && ai && (
            <Card>
              <h2 className="mb-2 font-display text-lg font-semibold">AI assistant</h2>
              <AiPanel purposes={["lead_summary", "email_draft"]} entityId={lead.id} path={`/leads/${lead.id}`} history={aiHistory}
                claudeAllowed={ai.claude_allowed} canDraftEmail={perms.has("comms.draft")} />
            </Card>
          )}
        </div>

        <div className="space-y-4">
          <Card>
            <h2 className="mb-2 font-display text-lg font-semibold">Follow-ups</h2>
            <ul className="mb-3 space-y-2 text-sm">
              {followups.filter((f) => f.status === "open").map((f) => (
                <li key={f.id} className="rounded border border-line p-2">
                  <p className={new Date(f.due_at) < new Date() ? "font-medium text-brand-pink" : "font-medium"}>{fmtDateTime(f.due_at)} · {f.kind}</p>
                  {f.note && <p className="text-xs">{f.note}</p>}
                  <p className="text-xs text-muted">{nameOf(f.assigned_to)}</p>
                  {perms.has("calls.write") && <FollowupRowActions id={f.id} path={`/leads/${lead.id}`} />}
                </li>
              ))}
              {followups.every((f) => f.status !== "open") && <li className="text-muted">No open follow-ups.</li>}
            </ul>
            {perms.has("calls.write") && !lead.merged_into_id && <FollowupForm leadId={lead.id} />}
          </Card>

          <Card>
            <h2 className="mb-2 font-display text-lg font-semibold">Qualification</h2>
            {qualified ? (
              <div className="space-y-3">
                <Alert tone="success">Qualified on {fmtDateTime(lead.qualified_at)} by {nameOf(lead.qualified_by)}.</Alert>
                {opportunities.map((o) => <p key={o.id} className="text-sm">Opportunity: <Link className="underline" href={`/sales/${o.id}`}>{o.title}</Link> ({o.stage})</p>)}
                {perms.has("sales.write") && <p className="text-sm"><Link className="underline" href={`/estimates?lead=${lead.id}&for=${encodeURIComponent(lead.company_name ?? lead.contact_name ?? "")}`} data-testid="lead-new-estimate">Start an estimate for this lead</Link></p>}
                {perms.has("sales.write") && opportunities.length === 0 && <NewOpportunityForm leadId={lead.id} defaultTitle={`${lead.company_name ?? lead.contact_name ?? "New client"} engagement`} />}
              </div>
            ) : perms.has("leads.qualify") && !["archived", "converted"].includes(lead.status) && !lead.merged_into_id ? (
              <QualificationForm leadId={lead.id} />
            ) : (
              <p className="text-sm text-muted">Not qualified. An authorised reviewer must approve qualification.</p>
            )}
            {reviews.length > 0 && (
              <ul className="mt-3 space-y-2 border-t border-line pt-3 text-sm">
                {reviews.map((r) => (
                  <li key={r.id as string}>
                    <p className="font-medium">{humanize(r.decision as string)} · {fmtDateTime(r.created_at as string)}</p>
                    <p className="text-xs text-muted">{nameOf(r.reviewer_id as string)} · {humanize(r.prior_status as string)} → {humanize(r.resulting_status as string)}</p>
                    {r.decision === "approved" && <p className="text-xs">{QUALIFICATION_CRITERIA.map(([, l]) => l).join(", ")}: met</p>}
                    {r.reason ? <p className="text-xs">{r.reason as string}</p> : null}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          {(referral || perms.has("referrals.manage")) && (
            <Card data-testid="lead-referral">
              <h2 className="mb-2 font-display text-lg font-semibold">Referral</h2>
              {referral ? (
                <p className="text-sm">Referred by <b>{referral.referral_partners?.name}</b> ({referral.referral_partners?.code}) · {humanize(referral.status)}</p>
              ) : !lead.merged_into_id ? <AttributeForm leadId={lead.id} /> : null}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}

function Item({ k, v }: { k: string; v: string | null | undefined }) {
  return (<div><dt className="text-xs text-muted">{k}</dt><dd>{v || "—"}</dd></div>);
}

function describeActivity(a: { kind: string; body: string | null; metadata: Record<string, unknown> }) {
  const m = a.metadata;
  switch (a.kind) {
    case "created": return `Lead captured from ${humanize(String(m.source))} (priority ${m.priority}).`;
    case "status_change": return `Status: ${humanize(String(m.from))} → ${humanize(String(m.to))}`;
    case "assignment": return m.to ? "Owner changed." : "Lead unassigned.";
    case "call": return `Call: ${humanize(String(m.outcome))}${a.body ? `. ${a.body}` : ""}`;
    case "qualification": return `Qualification ${humanize(String(m.decision))}${a.body ? `: ${a.body}` : ""}`;
    case "merge": return `Merged a duplicate lead (original source ${humanize(String(m.merged_source))}).${a.body ? ` ${a.body}` : ""}`;
    case "followup": return `Follow-up ${humanize(String(m.status))}${a.body ? `: ${a.body}` : ""}`;
    default: return a.body ?? "";
  }
}
