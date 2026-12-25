import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { referralOverview } from "@/server/referrals/referrals";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { SmallAction } from "@/components/sales/sales-forms";
import { PartnerForm, RedeemForm, ReferralSettingsForm, VoidReferralForm } from "@/components/referrals/referral-forms";
import { fmtDate, fmtDateTime, humanize } from "@/lib/format";
import * as A from "./actions";

export const metadata = { title: "Referrals" };

export default async function ReferralsPage() {
  const ctx = await requireStaffPage("referrals.manage");
  const o = await referralOverview(ctx);
  const cond = o.settings.release_condition === "first_payment_received" ? "the client's first payment is recorded" : "the client's first invoice is fully paid";
  return (
    <>
      <PageHeader title="Referral partners" description="Partners, the leads they referred, and their points. A lead can be attributed to one partner only." />
      <div className="space-y-4">
        <Card className="space-y-2">
          <h2 className="font-display text-lg font-semibold">Rules</h2>
          <p className="text-sm text-muted">Conversion points are released only after {cond}, checked against recorded payments.</p>
          <ReferralSettingsForm s={o.settings} />
        </Card>
        <Card className="space-y-3">
          <h2 className="font-display text-lg font-semibold">Partners</h2>
          {o.partners.length === 0 ? <Empty title="No referral partners yet" /> : (
            <div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-sm">
              <thead><tr className="text-left text-xs text-muted"><th className="py-1">Code</th><th>Name</th><th>Contact</th><th>Referred</th><th>Rewarded</th><th>Points</th><th /></tr></thead>
              <tbody>{o.partners.map((p) => (
                <tr key={p.id} className="border-t border-line" data-testid="partner-row"><td className="py-1 font-mono">{p.code}</td><td>{p.name}{p.organisation ? `, ${p.organisation}` : ""} {!p.active && <Badge>inactive</Badge>}</td>
                  <td>{[p.email, p.phone].filter(Boolean).join(" · ")}</td><td>{p.referred}</td><td>{p.released}</td><td>{p.balance}</td>
                  <td><SmallAction label={p.active ? "Deactivate" : "Activate"} variant="ghost" action={A.setPartnerActiveAction.bind(null, { id: p.id, active: !p.active })} /></td></tr>
              ))}</tbody>
            </table></div>
          )}
          <PartnerForm />
        </Card>
        <Card className="space-y-2">
          <h2 className="font-display text-lg font-semibold">Referred leads</h2>
          {o.referrals.length === 0 ? <p className="text-sm text-muted">Attribute a lead from its page using the partner&apos;s code.</p> : (
            <ul className="divide-y divide-line text-sm">{o.referrals.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="referral-row">
                <Link className="font-medium underline" href={`/leads/${r.lead_id}`}>{r.leads?.company_name || r.leads?.contact_name || "Lead"}</Link>
                <span className="text-muted">via {r.referral_partners?.name} ({r.referral_partners?.code}) · {fmtDate(r.attributed_at)} · lead {humanize(r.leads?.status ?? "")}</span>
                <Badge tone={r.status === "reward_released" ? "good" : r.status === "void" ? "neutral" : "info"}>{humanize(r.status)}</Badge>
                {r.release_evidence && <span className="text-xs text-muted">{r.release_evidence}</span>}
                {r.void_reason && <span className="text-xs text-muted">{r.void_reason}</span>}
                {r.status === "referred" && <><SmallAction label="Release conversion reward" action={A.releaseRewardAction.bind(null, { id: r.id })} okMsg="Reward released." /><VoidReferralForm id={r.id} /></>}
              </li>
            ))}</ul>
          )}
        </Card>
        <Card className="space-y-2">
          <h2 className="font-display text-lg font-semibold">Rewards and points history</h2>
          {o.partners.some((p) => p.balance > 0) && <RedeemForm partners={o.partners.filter((p) => p.balance > 0).map((p) => ({ id: p.id, label: `${p.name} (${p.code})`, balance: p.balance }))} />}
          {o.ledger.length === 0 ? <p className="text-sm text-muted">No points yet.</p> : (
            <ul className="text-sm">{o.ledger.map((l, i) => {
              const p = o.partners.find((x) => x.id === l.partner_id);
              return <li key={i}>{fmtDateTime(l.created_at)} · {p?.name} · {humanize(l.kind)} <b>{l.points > 0 ? `+${l.points}` : l.points}</b> {l.note && <span className="text-muted">· {l.note}</span>}</li>;
            })}</ul>
          )}
        </Card>
      </div>
    </>
  );
}
