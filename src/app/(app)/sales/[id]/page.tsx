import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getOpportunity } from "@/server/sales/sales";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtMoney, toLocalInput } from "@/lib/format";
import { DiscoveryForm, FactForm, NewBrdButton, NewQuoteButton, ResearchForm, SmallAction, StageControl } from "@/components/sales/sales-forms";
import { reviewResearchAction } from "../actions";
import { AiPanel } from "@/components/ai/ai-panel";
import { aiSettings, recentAi } from "@/server/ai/ai";

export const metadata = { title: "Opportunity" };

const tone = (s: string) => (["approved", "accepted", "won"].includes(s) ? "good" : ["rejected", "declined", "lost"].includes(s) ? "bad" : ["submitted", "sent"].includes(s) ? "info" : "neutral") as "good" | "bad" | "info" | "neutral";

export default async function OpportunityPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("sales.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try { data = await getOpportunity(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { opp, discovery, research, brds, quotes } = data;
  const write = ctx.user.permissions.has("sales.write");
  const approvedBrd = brds.find((b) => b.status === "approved");
  const openDraft = brds.find((b) => b.status === "draft" || b.status === "submitted");
  const r = research[0];
  const lead = opp.lead;
  const canAi = ctx.user.permissions.has("ai.use");
  const ai = canAi ? await aiSettings(ctx) : null;
  const aiHistory = canAi ? await Promise.all(discovery.map((d) => recentAi(ctx, "discovery", d.id, 3))) : [];

  return (
    <>
      <PageHeader title={opp.title} description={[lead?.company_name ?? lead?.contact_name, `Opened ${fmtDate(opp.created_at)}`].filter(Boolean).join(" · ")}
        actions={lead ? <Link href={`/leads/${lead.id}`} className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">View lead</Link> : null} />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card className="space-y-3">
            <div className="flex flex-wrap gap-2"><Badge tone={tone(opp.stage)}>{opp.stage}</Badge><Badge>Estimate {fmtMoney(opp.estimated_value, opp.currency)}</Badge>{opp.expected_close_date && <Badge>Close {fmtDate(opp.expected_close_date)}</Badge>}</div>
            {opp.lost_reason && <Alert tone="warn">Lost: {opp.lost_reason}</Alert>}
            {lead?.requirement && <p className="text-sm"><span className="font-medium">Requirement:</span> {lead.requirement}</p>}
            {write && <StageControl id={opp.id} stage={opp.stage} />}
          </Card>

          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">1. Discovery</h2>
            {discovery.map((d) => (
              <details key={d.id} className="rounded-md border border-line p-3" open={discovery.length === 1}>
                <summary className="cursor-pointer text-sm font-medium">{d.title} · {fmtDateTime(d.meeting_at)}</summary>
                <div className="mt-3">
                  {write ? (
                    <DiscoveryForm opportunityId={opp.id} initial={{ id: d.id, title: d.title, meeting_at: d.meeting_at ? toLocalInput(new Date(d.meeting_at)) : "", attendees: d.attendees.map((a) => a.line).join("\n"), meet_url: d.meet_url ?? "", notes: d.notes ?? "", questions: d.questions ?? "", actions: d.actions ?? "", next_steps: d.next_steps ?? "", recording_consent: d.recording_consent }} />
                  ) : <p className="whitespace-pre-wrap text-sm">{d.notes}</p>}
                  {ai && d.notes && (
                    <div className="mt-3 border-t border-line pt-3">
                      <AiPanel purposes={["discovery_extract"]} entityId={d.id} path={`/sales/${opp.id}`} history={aiHistory[discovery.indexOf(d)] ?? []} claudeAllowed={ai.claude_allowed} />
                    </div>
                  )}
                </div>
              </details>
            ))}
            {write && <details className="rounded-md border border-dashed border-line p-3" open={discovery.length === 0}><summary className="cursor-pointer text-sm font-medium">Add a discovery meeting</summary><div className="mt-3"><DiscoveryForm opportunityId={opp.id} /></div></details>}
          </Card>

          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">2. Research</h2>
            <p className="text-sm text-muted">Mark each finding as a verified fact (with its source) or a hypothesis. AI suggestions arrive as hypotheses only.</p>
            {write ? <ResearchForm opportunityId={opp.id} initial={r ? { ...r, id: r.id } as never : undefined} /> : null}
            {r && (
              <>
                <ul className="space-y-2">
                  {r.facts.map((fct) => (
                    <li key={fct.id} className="rounded-md border border-line p-2 text-sm">
                      <Badge tone={fct.kind === "verified" ? "good" : "warn"}>{fct.kind === "verified" ? "Verified" : "Hypothesis"}</Badge>{fct.ai_generated && <Badge tone="info">AI</Badge>} {fct.statement}
                      {(fct.source_url || fct.source_note) && <div className="mt-1 text-xs text-muted">Source: {fct.source_url ? <a className="underline" href={fct.source_url} target="_blank" rel="noreferrer noopener">{fct.source_url}</a> : null} {fct.source_note}</div>}
                    </li>
                  ))}
                </ul>
                {write && <FactForm researchId={r.id} opportunityId={opp.id} />}
                {r.reviewed_at ? <p className="text-sm text-muted">Reviewed {fmtDateTime(r.reviewed_at)}</p> : write && <SmallAction label="Mark research reviewed" action={reviewResearchAction.bind(null, { id: r.id, opportunity_id: opp.id })} />}
              </>
            )}
          </Card>

          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">3. Business requirements (BRD)</h2>
            <p className="text-sm text-muted">Approved versions are locked. Changes create a new version.</p>
            <ul className="space-y-1 text-sm">
              {brds.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center gap-2">
                  <Link className="font-medium underline" href={`/sales/brd/${b.id}`}>Version {b.version}</Link><Badge tone={tone(b.status)}>{b.status}</Badge>
                  {b.change_summary && <span className="text-muted">{b.change_summary}</span>}
                  <a className="text-xs underline" href={`/api/sales/brd/${b.id}/pdf`} target="_blank">PDF</a>
                </li>
              ))}
            </ul>
            {write && !openDraft && <NewBrdButton opportunityId={opp.id} hasPrevious={brds.length > 0} />}
            {openDraft && <Alert tone="info">Version {openDraft.version} is {openDraft.status}. <Link className="underline" href={`/sales/brd/${openDraft.id}`}>Open it</Link>.</Alert>}
          </Card>

          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">4. Quotations</h2>
            {!approvedBrd && <Alert tone="info">A quotation can be drafted once a BRD version is approved.</Alert>}
            <ul className="space-y-1 text-sm">
              {quotes.map((q) => (
                <li key={q.id} className="flex flex-wrap items-center gap-2">
                  <Link className="font-medium underline" href={`/sales/quotes/${q.id}`}>{q.number ?? "Draft"} · v{q.version}</Link><Badge tone={tone(q.status)}>{q.status}</Badge>
                  <span>{fmtMoney(q.total, q.currency)}</span>
                </li>
              ))}
            </ul>
            {write && approvedBrd && !quotes.some((q) => ["draft", "submitted"].includes(q.status)) && <NewQuoteButton opportunityId={opp.id} />}
          </Card>
        </div>
        <div className="space-y-4">
          <Card className="space-y-1 text-sm">
            <h2 className="font-display text-base font-semibold">Contact</h2>
            <p>{lead?.contact_name ?? "—"}</p><p>{lead?.company_name}</p><p>{lead?.phone_e164}</p><p>{lead?.email}</p>
          </Card>
        </div>
      </div>
    </>
  );
}
