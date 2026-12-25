import { requireStaffPage } from "@/server/auth/session";
import { crmOverview } from "@/server/crm/metrics";
import { Card, PageHeader, Alert } from "@/components/ui";
import { SourceChart } from "@/components/charts";

export const metadata = { title: "Dashboard" };

export default async function Overview({ searchParams }: { searchParams: Promise<{ denied?: string }> }) {
  const ctx = await requireStaffPage();
  const sp = await searchParams;
  const canLeads = ctx.user.permissions.has("leads.read_assigned") || ctx.user.permissions.has("leads.read_all");
  const m = canLeads ? await crmOverview(ctx) : null;
  return (
    <>
      <PageHeader title={`Hello${ctx.user.fullName ? `, ${ctx.user.fullName.split(" ")[0]}` : ""}`} description="Today's actions and alerts. Every number here is counted from saved records." />
      {sp.denied && <div className="mb-4"><Alert tone="warn">You do not have access to that page.</Alert></div>}
      {m ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label="My follow-ups due today" value={m.dueToday} href="/followups?range=today" />
            <Stat label="My overdue follow-ups" value={m.overdue} href="/followups?range=overdue" tone={m.overdue ? "bad" : undefined} />
            <Stat label="New, unassigned leads" value={m.unassignedNew} href="/leads?status=new&owner=unassigned" />
            <Stat label="Open leads" value={m.openLeads} href="/leads" />
            <Stat label="Qualified this month" value={m.qualifiedThisMonth} href="/leads?status=qualified&view=all" />
          </div>
          <Card className="mt-6">
            <h2 className="font-display text-lg font-semibold">Leads captured by source, last 30 days</h2>
            <p className="text-xs text-muted">Actual counts by original source ({m.last30Total} leads).</p>
            {m.last30Total ? <SourceChart data={m.last30BySource} /> : <p className="py-8 text-center text-sm text-muted">No leads captured in the last 30 days.</p>}
          </Card>
        </>
      ) : (
        <Card><p className="text-sm text-muted">Your tasks and timesheets will appear here once the delivery module is live.</p></Card>
      )}
    </>
  );
}

function Stat({ label, value, href, tone }: { label: string; value: number; href: string; tone?: "bad" }) {
  return (
    <a href={href} className="rounded-lg border border-line bg-white p-4 hover:border-ink">
      <p className="text-xs text-muted">{label}</p>
      <p className={`mt-1 font-display text-3xl font-semibold ${tone === "bad" ? "text-brand-pink" : ""}`}>{value}</p>
    </a>
  );
}
