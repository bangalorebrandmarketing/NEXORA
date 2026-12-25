import { requireStaffPage } from "@/server/auth/session";
import { approvalQueue, myTasks, myTimesheet } from "@/server/delivery/delivery";
import { CATEGORY_LABELS } from "@/server/delivery/schemas";
import { Alert, Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { SmallAction } from "@/components/sales/sales-forms";
import * as A from "../work/actions";
import { EntryDecision, SubmitTimesheetButton, TimesheetForm } from "@/components/delivery/delivery-forms";

export const metadata = { title: "Timesheets" };
const tone = (s: string) => (s === "approved" ? "good" : s === "rejected" ? "bad" : s === "submitted" ? "info" : "neutral") as "good" | "bad" | "info" | "neutral";

export default async function TimesheetsPage() {
  const ctx = await requireStaffPage("timesheets.write_own");
  const [{ me, entries }, tasks] = await Promise.all([myTimesheet(ctx), myTasks(ctx)]);
  const queue = ctx.user.permissions.has("timesheets.approve") ? await approvalQueue(ctx) : null;
  const taskTitle = new Map(tasks.map((t) => [t.id, `${t.client_name}: ${t.title}`]));
  const drafts = entries.filter((e) => ["draft", "rejected"].includes(e.status)).map((e) => e.id);
  const total = (s: string) => entries.filter((e) => e.status === s).reduce((a, e) => a + Number(e.hours), 0);
  return (
    <>
      <PageHeader title="Timesheets" description="Log your hours daily. Approved hours count as delivery hours; they never appear to clients." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          {!me ? <Alert tone="info">Your login is not linked to a team member yet. Ask an admin to link it in People.</Alert> : (
            <Card className="space-y-3">
              <h2 className="font-display text-lg font-semibold">My time (last 3 weeks)</h2>
              <TimesheetForm tasks={tasks.filter((t) => !["done", "cancelled"].includes(t.status)).map((t) => ({ id: t.id, label: `${t.client_name}: ${t.title}` }))} />
              <p className="text-sm">Draft {total("draft")} h · submitted {total("submitted")} h · approved {total("approved")} h</p>
              <ul className="divide-y divide-line text-sm">{entries.map((e) => (
                <li key={e.id} className="flex flex-wrap items-center gap-2 py-2" data-testid="entry">
                  <span className="w-24">{fmtDate(e.work_date)}</span><span className="w-12 font-medium">{Number(e.hours)} h</span>
                  <span className="flex-1">{e.task_id ? taskTitle.get(e.task_id) ?? "Client task" : CATEGORY_LABELS[e.category]}{e.note && <span className="text-muted"> · {e.note}</span>}</span>
                  <Badge tone={tone(e.status)}>{e.status}</Badge>
                  {e.decision_note && <span className="text-xs text-muted">{e.decision_note}</span>}
                  {["draft", "rejected"].includes(e.status) && <SmallAction label="Delete" variant="ghost" action={A.deleteEntryAction.bind(null, { id: e.id })} />}
                </li>
              ))}{entries.length === 0 && <li className="py-2 text-muted">No time logged yet.</li>}</ul>
              <SubmitTimesheetButton ids={drafts} />
            </Card>
          )}
        </div>
        {queue && (
          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">Waiting for approval</h2>
            {queue.filter((q) => !q.own).length === 0 ? <Empty title="Nothing to approve." /> : (
              <ul className="space-y-3 text-sm">{queue.filter((q) => !q.own).map((q) => (
                <li key={q.id} className="rounded-md border border-line p-2" data-testid="approval">
                  <div className="font-medium">{q.person} · {fmtDate(q.work_date)} · {Number(q.hours)} h {q.kind === "contract" && <Badge>contract</Badge>}</div>
                  <p className="text-xs text-muted">{q.task ?? CATEGORY_LABELS[q.category]}{q.note && ` · ${q.note}`}</p>
                  <div className="mt-1"><EntryDecision id={q.id} contract={q.kind === "contract"} hours={String(Number(q.hours))} /></div>
                </li>
              ))}</ul>
            )}
            <p className="text-xs text-muted">You cannot approve your own time.</p>
          </Card>
        )}
      </div>
    </>
  );
}
