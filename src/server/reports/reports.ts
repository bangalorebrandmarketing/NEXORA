import "server-only";
import { can, requireStaff, unwrap, type Ctx } from "@/server/context";

/**
 * Reports. Every number is counted from stored records (actual). Planned hours are estimates and are
 * labelled so; nothing here is AI-inferred. Each section is shown only to people with the matching permission,
 * and every query also runs under the reader's row-level security.
 */
const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);
const num = (v: unknown) => Number(v ?? 0);
const sum = <T,>(xs: T[], f: (x: T) => number) => xs.reduce((a, x) => a + f(x), 0);
const tally = <T,>(xs: T[], key: (x: T) => string | null | undefined) => {
  const m = new Map<string, number>();
  for (const x of xs) { const k = key(x) || "Not recorded"; m.set(k, (m.get(k) ?? 0) + 1); }
  return [...m.entries()].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count);
};
/** Indian financial year start (1 April). */
export function fyStart(now: Date) {
  const y = now.getUTCMonth() >= 3 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return `${y}-04-01`;
}
const OPEN_LEAD = ["new", "contact_attempted", "connected", "interested", "qualified", "discovery_scheduled", "opportunity", "proposal_in_progress", "proposal_sent", "negotiation", "nurture"];

export async function reports(ctx: Ctx, now = new Date()) {
  requireStaff(ctx);
  const today = iso(now);
  const d30 = new Date(now.getTime() - 30 * DAY).toISOString();
  const d90 = new Date(now.getTime() - 90 * DAY).toISOString();
  const monthStart = `${today.slice(0, 7)}-01`;
  const fy = fyStart(now);
  const out: Record<string, unknown> = { generatedAt: now.toISOString(), fyStart: fy };
  const sb = ctx.supabase;

  if (can(ctx, "reports.read")) {
    const [leads90, opps, clients30, engagements, followups, quotes] = await Promise.all([
      sb.from("leads").select("original_source,status,captured_at,qualified_at,campaign_name,utm_campaign,lost_reason,client_id").gte("captured_at", d90).is("merged_into_id", null).limit(10000),
      sb.from("opportunities").select("stage,updated_at").limit(5000),
      sb.from("clients").select("id", { count: "exact", head: true }).gte("created_at", d30),
      sb.from("engagements").select("id,type,status,title,original_end_date,revised_end_date").limit(2000),
      sb.from("followups").select("id", { count: "exact", head: true }).eq("status", "open").lt("due_at", now.toISOString()),
      sb.from("quotations").select("status,updated_at").in("status", ["accepted", "declined"]).gte("updated_at", new Date(now.getTime() - 180 * DAY).toISOString()),
    ]);
    const L = unwrap(leads90) as { original_source: string; status: string; captured_at: string; qualified_at: string | null; campaign_name: string | null; utm_campaign: string | null; lost_reason: string | null; client_id: string | null }[];
    const L30 = L.filter((l) => l.captured_at >= d30);
    const O = unwrap(opps) as { stage: string }[];
    const E = unwrap(engagements) as { id: string; type: string; status: string; title: string; original_end_date: string; revised_end_date: string | null }[];
    const Q = unwrap(quotes) as { status: string }[];
    const openAll = unwrap(await sb.from("leads").select("captured_at").in("status", OPEN_LEAD).is("merged_into_id", null).limit(10000)) as { captured_at: string }[];
    const age = (c: string) => (now.getTime() - new Date(c).getTime()) / DAY;
    out.executive = {
      leads30: L30.length,
      bySource30: tally(L30, (l) => l.original_source),
      qualified30: L.filter((l) => l.qualified_at && l.qualified_at >= d30).length,
      openOpportunities: O.filter((o) => !["won", "lost"].includes(o.stage)).length,
      newClients30: clients30.count ?? 0,
      activeEngagements: E.filter((e) => e.status === "active").length,
    };
    out.sales = {
      aging: [
        { label: "0–7 days", count: openAll.filter((l) => age(l.captured_at) <= 7).length },
        { label: "8–30 days", count: openAll.filter((l) => age(l.captured_at) > 7 && age(l.captured_at) <= 30).length },
        { label: "31–90 days", count: openAll.filter((l) => age(l.captured_at) > 30 && age(l.captured_at) <= 90).length },
        { label: "Over 90 days", count: openAll.filter((l) => age(l.captured_at) > 90).length },
      ],
      overdueFollowups: followups.count ?? 0,
      pipeline: ["discovery", "research", "brd", "proposal", "negotiation", "won", "lost"].map((s) => ({ label: s, count: O.filter((o) => o.stage === s).length })),
      lostReasons90: tally(L.filter((l) => l.status === "lost"), (l) => l.lost_reason).slice(0, 6),
      quotesWon180: Q.filter((q) => q.status === "accepted").length,
      quotesLost180: Q.filter((q) => q.status === "declined").length,
    };
    const byCampaign = new Map<string, { leads: number; qualified: number; converted: number }>();
    for (const l of L) {
      const k = l.campaign_name || l.utm_campaign || `(${l.original_source}, no campaign)`;
      const c = byCampaign.get(k) ?? { leads: 0, qualified: 0, converted: 0 };
      c.leads++; if (l.qualified_at) c.qualified++; if (l.client_id) c.converted++;
      byCampaign.set(k, c);
    }
    out.marketing = { campaigns90: [...byCampaign.entries()].map(([label, v]) => ({ label, ...v })).sort((a, b) => b.leads - a.leads).slice(0, 15) };

    const ret = E.filter((e) => e.type === "retainer" && ["active", "paused"].includes(e.status));
    const [periods, dels] = await Promise.all([
      sb.from("retainer_periods").select("engagement_id,end_date,status").eq("status", "active"),
      sb.from("deliverables").select("engagement_id,status,client_decision_due,period_id").in("status", ["awaiting_client", "planned", "production", "internal_qa", "submitted", "revision"]).limit(5000),
    ]);
    const P = unwrap(periods) as { engagement_id: string; end_date: string }[];
    const D = unwrap(dels) as { engagement_id: string; status: string; client_decision_due: string | null; period_id: string | null }[];
    const in60 = iso(new Date(now.getTime() + 60 * DAY));
    out.retainers = {
      active: ret.length,
      awaitingClient: D.filter((d) => d.status === "awaiting_client").length,
      clientDecisionsOverdue: D.filter((d) => d.status === "awaiting_client" && d.client_decision_due && d.client_decision_due < today).length,
      // A commitment is at risk when its period ends within 7 days and deliverables are still open.
      atRisk: P.filter((p) => p.end_date <= iso(new Date(now.getTime() + 7 * DAY)) && D.some((d) => d.engagement_id === p.engagement_id)).length,
      renewals60: ret.filter((e) => (e.revised_end_date ?? e.original_end_date) <= in60).map((e) => ({ id: e.id, title: e.title, ends: e.revised_end_date ?? e.original_end_date })),
    };

    const [tasks, hours] = await Promise.all([
      sb.from("tasks").select("engagement_id,status,planned_hours,due_date").limit(10000),
      sb.from("timesheet_entries").select("engagement_id,hours").in("status", ["submitted", "approved"]).not("engagement_id", "is", null).limit(20000),
    ]);
    const T = unwrap(tasks) as { engagement_id: string; status: string; planned_hours: string; due_date: string | null }[];
    const H = unwrap(hours) as { engagement_id: string; hours: string }[];
    const active = E.filter((e) => e.status === "active");
    out.projects = {
      blocked: T.filter((t) => t.status === "blocked").length,
      overdue: T.filter((t) => !["done", "cancelled"].includes(t.status) && t.due_date && t.due_date < today).length,
      hours: active.map((e) => ({
        id: e.id, title: e.title,
        planned: sum(T.filter((t) => t.engagement_id === e.id), (t) => num(t.planned_hours)),
        logged: sum(H.filter((h) => h.engagement_id === e.id), (h) => num(h.hours)),
      })).filter((r) => r.planned || r.logged).sort((a, b) => b.logged - a.logged).slice(0, 12),
    };
  }

  if (can(ctx, "people.read")) {
    const [people, ts] = await Promise.all([
      sb.from("manpower").select("id,full_name,weekly_capacity_hours,status").eq("status", "active"),
      sb.from("timesheet_entries").select("manpower_id,hours,status").gte("work_date", monthStart).in("status", ["submitted", "approved"]).limit(20000),
    ]);
    const M = unwrap(people) as { id: string; full_name: string; weekly_capacity_hours: string | null }[];
    const TS = unwrap(ts) as { manpower_id: string; hours: string }[];
    const manpower: Record<string, unknown> = {
      month: monthStart,
      people: M.map((m) => ({ id: m.id, name: m.full_name, capacityWeekly: m.weekly_capacity_hours == null ? null : num(m.weekly_capacity_hours), logged: sum(TS.filter((t) => t.manpower_id === m.id), (t) => num(t.hours)) }))
        .sort((a, b) => b.logged - a.logged),
    };
    if (can(ctx, "people.costs")) {
      const ph = unwrap(await sb.from("payable_hours").select("hours,amount").eq("status", "unpaid").limit(20000)) as { hours: string; amount: string }[];
      manpower.unpaidHours = sum(ph, (p) => num(p.hours));
      manpower.unpaidAmount = sum(ph, (p) => num(p.amount));
    }
    out.manpower = manpower;
  }

  if (can(ctx, "finance.read")) {
    const [invFy, payFy, open, exp] = await Promise.all([
      sb.from("invoices").select("total,tax_total,issue_date").in("status", ["issued", "partially_paid", "paid"]).gte("issue_date", fy),
      sb.from("payments").select("amount,received_on").gte("received_on", fy),
      sb.from("invoices").select("balance,due_date").in("status", ["issued", "partially_paid"]),
      sb.from("expenses").select("amount,spent_on,engagement_id").gte("spent_on", fy),
    ]);
    const I = unwrap(invFy) as { total: string; issue_date: string }[];
    const Pm = unwrap(payFy) as { amount: string; received_on: string }[];
    const Op = unwrap(open) as { balance: string; due_date: string | null }[];
    const Ex = unwrap(exp) as { amount: string; spent_on: string; engagement_id: string | null }[];
    out.finance = {
      invoicedFy: sum(I, (i) => num(i.total)), invoicedMonth: sum(I.filter((i) => i.issue_date >= monthStart), (i) => num(i.total)),
      receivedFy: sum(Pm, (p) => num(p.amount)), receivedMonth: sum(Pm.filter((p) => p.received_on >= monthStart), (p) => num(p.amount)),
      outstanding: sum(Op, (o) => num(o.balance)), overdue: sum(Op.filter((o) => o.due_date && o.due_date < today), (o) => num(o.balance)),
      expensesFy: sum(Ex, (e) => num(e.amount)), directFy: sum(Ex.filter((e) => e.engagement_id), (e) => num(e.amount)),
      overheadFy: sum(Ex.filter((e) => !e.engagement_id), (e) => num(e.amount)),
    };
  }

  if (can(ctx, "tools.manage") || can(ctx, "finance.read")) {
    const subs = unwrap(await sb.from("tool_subscriptions").select("id,vendor,plan,monthly_cost,renewal_date").eq("status", "active").order("renewal_date")) as
      { id: string; vendor: string; plan: string | null; monthly_cost: string | null; renewal_date: string | null }[];
    const in30 = iso(new Date(now.getTime() + 30 * DAY));
    out.tools = {
      active: subs.length,
      monthlyTotal: sum(subs, (s) => num(s.monthly_cost)),
      costMissing: subs.filter((s) => s.monthly_cost == null).length,
      renewals30: subs.filter((s) => s.renewal_date && s.renewal_date <= in30).map((s) => ({ id: s.id, label: `${s.vendor}${s.plan ? ` (${s.plan})` : ""}`, date: s.renewal_date! })),
    };
  }

  if (can(ctx, "referrals.manage") || can(ctx, "reports.read")) {
    const r = unwrap(await sb.from("referrals").select("status, referral_partners(name,code)").neq("status", "void").limit(5000)) as unknown as { status: string; referral_partners: { name: string; code: string } | null }[];
    out.referrals = { total: r.length, released: r.filter((x) => x.status === "reward_released").length, byPartner: tally(r, (x) => x.referral_partners && `${x.referral_partners.name} (${x.referral_partners.code})`).slice(0, 10) };
  }
  return out as unknown as ReportData;
}

type Count = { label: string; count: number };
export interface ReportData {
  generatedAt: string; fyStart: string;
  executive?: { leads30: number; bySource30: Count[]; qualified30: number; openOpportunities: number; newClients30: number; activeEngagements: number };
  sales?: { aging: Count[]; overdueFollowups: number; pipeline: Count[]; lostReasons90: Count[]; quotesWon180: number; quotesLost180: number };
  marketing?: { campaigns90: { label: string; leads: number; qualified: number; converted: number }[] };
  retainers?: { active: number; awaitingClient: number; clientDecisionsOverdue: number; atRisk: number; renewals60: { id: string; title: string; ends: string }[] };
  projects?: { blocked: number; overdue: number; hours: { id: string; title: string; planned: number; logged: number }[] };
  manpower?: { month: string; people: { id: string; name: string; capacityWeekly: number | null; logged: number }[]; unpaidHours?: number; unpaidAmount?: number };
  finance?: { invoicedFy: number; invoicedMonth: number; receivedFy: number; receivedMonth: number; outstanding: number; overdue: number; expensesFy: number; directFy: number; overheadFy: number };
  tools?: { active: number; monthlyTotal: number; costMissing: number; renewals30: { id: string; label: string; date: string }[] };
  referrals?: { total: number; released: number; byPartner: Count[] };
}
