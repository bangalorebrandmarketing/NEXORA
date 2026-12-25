import Link from "next/link";
import type { ReactNode } from "react";
import { requireStaffPage } from "@/server/auth/session";
import { reports } from "@/server/reports/reports";
import { Badge, Card, PageHeader } from "@/components/ui";
import { fmtDate, fmtMoney, humanize } from "@/lib/format";

export const metadata = { title: "Reports" };

const Section = ({ title, note, children, id }: { title: string; note: string; children: ReactNode; id: string }) => (
  <Card className="space-y-3" data-testid={`report-${id}`}>
    <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-display text-lg font-semibold">{title}</h2><span className="text-xs text-muted">{note}</span></div>
    {children}
  </Card>
);
const Stat = ({ label, value, est }: { label: string; value: ReactNode; est?: boolean }) => (
  <div className="rounded-md border border-line p-3"><p className="text-xs text-muted">{label} {est && <Badge tone="warn">estimated</Badge>}</p><p className="mt-1 font-display text-2xl font-semibold">{value}</p></div>
);
const Bars = ({ rows }: { rows: { label: string; count: number }[] }) => {
  const max = Math.max(1, ...rows.map((r) => r.count));
  return rows.length === 0 ? <p className="text-sm text-muted">Nothing recorded.</p> : (
    <ul className="space-y-1 text-sm">{rows.map((r) => (
      <li key={r.label} className="grid grid-cols-[10rem_1fr_3rem] items-center gap-2"><span className="truncate">{humanize(r.label)}</span>
        <span className="h-2 rounded bg-blush"><span className="block h-2 rounded bg-brand-orange" style={{ width: `${(r.count / max) * 100}%` }} /></span><span className="text-right">{r.count}</span></li>
    ))}</ul>
  );
};

export default async function ReportsPage() {
  const ctx = await requireStaffPage("reports.read");
  const r = await reports(ctx);
  return (
    <>
      <PageHeader title="Reports" description="Actual figures counted from saved records unless marked estimated. A lead is not revenue; an engagement is not a lead." />
      <div className="space-y-4">
        {r.executive && (
          <Section id="executive" title="Executive" note="Actual · last 30 days unless stated">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
              <Stat label="Leads captured" value={r.executive.leads30} /><Stat label="Qualified by a person" value={r.executive.qualified30} />
              <Stat label="Open opportunities (now)" value={r.executive.openOpportunities} /><Stat label="New clients" value={r.executive.newClients30} />
              <Stat label="Active engagements (now)" value={r.executive.activeEngagements} />
              {r.finance && <Stat label={`Received since ${fmtDate(r.fyStart)}`} value={fmtMoney(r.finance.receivedFy)} />}
            </div>
            <Bars rows={r.executive.bySource30} />
          </Section>
        )}
        {r.sales && (
          <Section id="sales" title="CRM and sales" note="Actual">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Overdue follow-ups" value={r.sales.overdueFollowups} />
              <Stat label="Quotations accepted (180 days)" value={r.sales.quotesWon180} /><Stat label="Quotations declined (180 days)" value={r.sales.quotesLost180} />
            </div>
            <div className="grid gap-4 md:grid-cols-3">
              <div><p className="mb-1 text-sm font-medium">Open lead age</p><Bars rows={r.sales.aging} /></div>
              <div><p className="mb-1 text-sm font-medium">Pipeline by stage</p><Bars rows={r.sales.pipeline} /></div>
              <div><p className="mb-1 text-sm font-medium">Lost reasons (90 days)</p><Bars rows={r.sales.lostReasons90} /></div>
            </div>
          </Section>
        )}
        {r.marketing && (
          <Section id="marketing" title="Marketing attribution" note="Actual · leads captured in the last 90 days">
            <p className="text-xs text-muted">Ad spend is not connected (no ads reporting API is configured), so cost per lead is not shown.</p>
            {r.marketing.campaigns90.length === 0 ? <p className="text-sm text-muted">No leads in the last 90 days.</p> : (
              <table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted"><th>Campaign or source</th><th>Leads</th><th>Qualified</th><th>Became clients</th></tr></thead>
                <tbody>{r.marketing.campaigns90.map((c) => <tr key={c.label} className="border-t border-line"><td className="py-1">{c.label}</td><td>{c.leads}</td><td>{c.qualified}</td><td>{c.converted}</td></tr>)}</tbody></table>
            )}
          </Section>
        )}
        {r.projects && (
          <Section id="projects" title="Projects" note="Logged hours actual · planned hours estimated">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Blocked tasks" value={r.projects.blocked} /><Stat label="Overdue tasks" value={r.projects.overdue} /></div>
            {r.projects.hours.length > 0 && (
              <table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted"><th>Active engagement</th><th>Planned hours (estimate)</th><th>Logged hours</th></tr></thead>
                <tbody>{r.projects.hours.map((h) => <tr key={h.id} className="border-t border-line"><td className="py-1"><Link className="underline" href={`/engagements/${h.id}`}>{h.title}</Link></td><td>{h.planned.toFixed(1)}</td><td className={h.logged > h.planned && h.planned > 0 ? "text-brand-pink" : ""}>{h.logged.toFixed(1)}</td></tr>)}</tbody></table>
            )}
          </Section>
        )}
        {r.retainers && (
          <Section id="retainers" title="Retainers" note="Actual">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Active or paused retainers" value={r.retainers.active} /><Stat label="Deliverables awaiting client" value={r.retainers.awaitingClient} />
              <Stat label="Client decisions overdue" value={r.retainers.clientDecisionsOverdue} /><Stat label="Periods ending in 7 days with open work" value={r.retainers.atRisk} />
            </div>
            {r.retainers.renewals60.length > 0 && <ul className="text-sm"><li className="font-medium">Ending within 60 days</li>{r.retainers.renewals60.map((e) => <li key={e.id}><Link className="underline" href={`/engagements/${e.id}`}>{e.title}</Link> · {fmtDate(e.ends)}</li>)}</ul>}
          </Section>
        )}
        {r.manpower && (
          <Section id="manpower" title="Manpower" note={`Actual · submitted or approved hours since ${fmtDate(r.manpower.month)}`}>
            {r.manpower.unpaidHours != null && <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Unpaid contractor hours" value={r.manpower.unpaidHours.toFixed(1)} /><Stat label="Unpaid contractor amount (restricted)" value={fmtMoney(r.manpower.unpaidAmount ?? 0)} /></div>}
            <table className="w-full text-sm"><thead><tr className="text-left text-xs text-muted"><th>Person</th><th>Hours this month</th><th>Weekly capacity</th></tr></thead>
              <tbody>{r.manpower.people.map((p) => <tr key={p.id} className="border-t border-line"><td className="py-1">{p.name}</td><td>{p.logged.toFixed(1)}</td><td>{p.capacityWeekly ?? "not set"}</td></tr>)}</tbody></table>
          </Section>
        )}
        {r.finance && (
          <Section id="finance" title="Finance" note={`Actual · financial year from ${fmtDate(r.fyStart)}`}>
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat label="Invoiced this month" value={fmtMoney(r.finance.invoicedMonth)} /><Stat label="Received this month" value={fmtMoney(r.finance.receivedMonth)} />
              <Stat label="Invoiced this year" value={fmtMoney(r.finance.invoicedFy)} /><Stat label="Received this year" value={fmtMoney(r.finance.receivedFy)} />
              <Stat label="Outstanding" value={fmtMoney(r.finance.outstanding)} /><Stat label="Overdue" value={fmtMoney(r.finance.overdue)} />
              <Stat label="Direct expenses this year" value={fmtMoney(r.finance.directFy)} /><Stat label="Overhead this year" value={fmtMoney(r.finance.overheadFy)} />
            </div>
          </Section>
        )}
        {r.tools && (
          <Section id="tools" title="Tools" note="Actual · from recorded subscriptions">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Active subscriptions" value={r.tools.active} /><Stat label="Monthly cost" value={fmtMoney(r.tools.monthlyTotal)} />
              {r.tools.costMissing > 0 && <Stat label="Without a recorded cost" value={r.tools.costMissing} />}</div>
            {r.tools.renewals30.length > 0 && <ul className="text-sm"><li className="font-medium">Renewing within 30 days</li>{r.tools.renewals30.map((t) => <li key={t.id}>{t.label} · {fmtDate(t.date)}</li>)}</ul>}
          </Section>
        )}
        {r.referrals && (
          <Section id="referrals" title="Referrals" note="Actual">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4"><Stat label="Referred leads" value={r.referrals.total} /><Stat label="Rewards released" value={r.referrals.released} /></div>
            <Bars rows={r.referrals.byPartner} />
          </Section>
        )}
      </div>
    </>
  );
}
