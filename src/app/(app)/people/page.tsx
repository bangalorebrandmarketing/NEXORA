import { requireStaffPage } from "@/server/auth/session";
import { peopleOverview } from "@/server/delivery/delivery";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { SmallAction } from "@/components/sales/sales-forms";
import * as A from "../work/actions";
import { CostForm, LeaveForm, ManpowerForm } from "@/components/delivery/delivery-forms";

export const metadata = { title: "People" };

export default async function PeoplePage() {
  const ctx = await requireStaffPage("people.read");
  const { people, leave, costs, profiles } = await peopleOverview(ctx);
  const perms = ctx.user.permissions;
  const name = (id: string) => people.find((p) => p.id === id)?.full_name ?? "—";
  return (
    <>
      <PageHeader title="People" description="Employees and contractors, capacity, open work and leave. Costs are visible only to roles with cost access." />
      <div className="space-y-4">
        <Card className="overflow-x-auto p-0">
          {people.length === 0 ? <div className="p-4"><Empty title="No team members yet." /></div> : (
            <table className="w-full text-sm">
              <thead className="bg-blush text-left"><tr><th className="p-3">Name</th><th className="p-3">Type</th><th className="p-3">Role</th><th className="p-3">Weekly capacity</th><th className="p-3">Open planned hours</th>{perms.has("people.costs") && <th className="p-3">Cost basis (restricted)</th>}</tr></thead>
              <tbody>{people.map((p) => (
                <tr key={p.id} className="border-t border-line align-top" data-testid="person">
                  <td className="p-3"><span className="font-medium">{p.full_name}</span>{p.skills.length > 0 && <div className="text-xs text-muted">{p.skills.join(", ")}</div>}{!p.profile_id && <div className="text-xs text-muted">no login</div>}</td>
                  <td className="p-3"><Badge>{p.kind === "contract" ? "contract" : "salaried"}</Badge></td>
                  <td className="p-3">{p.role_label ?? "—"}</td>
                  <td className="p-3">{Number(p.weekly_capacity_hours)} h</td>
                  <td className="p-3">{p.open_planned_hours} h</td>
                  {perms.has("people.costs") && <td className="p-3"><CostForm manpowerId={p.id} kind={p.kind} c={costs.find((c) => c.manpower_id === p.id)} /></td>}
                </tr>
              ))}</tbody>
            </table>
          )}
        </Card>
        {perms.has("people.write") && (
          <Card className="space-y-2">
            <h2 className="font-display text-lg font-semibold">Add team member</h2>
            <ManpowerForm profiles={profiles.filter((pr) => !people.some((p) => p.profile_id === pr.id)).map((pr) => ({ id: pr.id, label: `${pr.full_name} (${pr.email})` }))} />
          </Card>
        )}
        <Card className="space-y-3">
          <h2 className="font-display text-lg font-semibold">Leave (current and upcoming)</h2>
          <ul className="space-y-1 text-sm">{leave.map((l) => (
            <li key={l.id} className="flex flex-wrap items-center gap-2"><span className="font-medium">{name(l.manpower_id)}</span><span>{fmtDate(l.start_date)} – {fmtDate(l.end_date)}</span><Badge>{l.kind}</Badge><Badge tone={l.status === "approved" ? "good" : l.status === "rejected" ? "bad" : "info"}>{l.status}</Badge>{l.note && <span className="text-xs text-muted">{l.note}</span>}
              {perms.has("people.write") && l.status === "requested" && <><SmallAction label="Approve" action={A.decideLeaveAction.bind(null, { id: l.id, approve: true })} /><SmallAction label="Reject" variant="ghost" action={A.decideLeaveAction.bind(null, { id: l.id, approve: false })} /></>}
            </li>
          ))}{leave.length === 0 && <li className="text-muted">No leave recorded.</li>}</ul>
          {perms.has("people.write") && people.length > 0 && <LeaveForm people={people.map((p) => ({ id: p.id, label: p.full_name }))} />}
        </Card>
      </div>
    </>
  );
}
