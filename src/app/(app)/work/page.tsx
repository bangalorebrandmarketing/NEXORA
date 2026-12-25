import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { myTasks, teamBoard } from "@/server/delivery/delivery";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtDate, humanize } from "@/lib/format";
import { TaskStatusControl } from "@/components/delivery/delivery-forms";

type BoardRow = Awaited<ReturnType<typeof teamBoard>>["overdue"][number];
function Section({ title, rows, testId }: { title: string; rows: BoardRow[]; testId: string }) {
  return (
    <Card className="space-y-2" data-testid={testId}>
      <h2 className="font-display text-base font-semibold">{title} <span className="text-muted">({rows.length})</span></h2>
      <ul className="space-y-1 text-sm">{rows.slice(0, 20).map((r) => (
        <li key={r.id}><Link className="underline" href={`/engagements/${r.engagement_id}`}>{r.title}</Link>
          <span className="text-xs text-muted"> · {r.engagements?.clients?.display_name}{r.due_date && ` · due ${fmtDate(r.due_date)}`}{r.assignee ? ` · ${r.assignee}` : " · unassigned"}{r.blocked_reason && ` · ${r.blocked_reason}`}{Number(r.planned_hours) > 0 && ` · ${r.actual_hours}/${Number(r.planned_hours)} h`}</span></li>
      ))}{rows.length === 0 && <li className="text-muted">None.</li>}</ul>
    </Card>
  );
}

export const metadata = { title: "My work" };
const tone = (s: string) => (s === "done" ? "good" : s === "blocked" ? "bad" : s === "awaiting_client" ? "warn" : s === "in_progress" || s === "in_review" ? "info" : "neutral") as "good" | "bad" | "warn" | "info" | "neutral";

export default async function WorkPage() {
  const ctx = await requireStaffPage("tasks.read_assigned");
  const mine = await myTasks(ctx);
  const board = ctx.user.permissions.has("tasks.read_all") ? await teamBoard(ctx) : null;
  const open = mine.filter((t) => !["done", "cancelled"].includes(t.status));
  return (
    <>
      <PageHeader title="My work" description="Your assigned tasks. Log the time in Timesheets." />
      <Card className="mb-4 space-y-3">
        <h2 className="font-display text-lg font-semibold">Assigned to me</h2>
        {open.length === 0 ? <Empty title="Nothing assigned to you right now." /> : (
          <ul className="space-y-3">{open.map((t) => (
            <li key={t.id} className="rounded-md border border-line p-3" data-testid="my-task">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{t.title}</span><Badge tone={tone(t.status)}>{humanize(t.status)}</Badge>{t.priority !== "normal" && <Badge tone={t.priority === "urgent" ? "bad" : "neutral"}>{t.priority}</Badge>}</div>
              <p className="text-xs text-muted">{t.client_name} · {t.engagement_title}{t.deliverable_title && ` · ${t.deliverable_title}`}{t.due_date && ` · due ${fmtDate(t.due_date)}`} · {Number(t.actual_hours)} of {Number(t.planned_hours)} h approved</p>
              {t.acceptance && <p className="text-xs">Done when: {t.acceptance}</p>}
              {t.blocked_reason && <p className="text-xs text-brand-pink">Blocked: {t.blocked_reason}</p>}
              <div className="mt-2"><TaskStatusControl id={t.id} status={t.status} team={false} /></div>
            </li>
          ))}</ul>
        )}
      </Card>
      {board && (
        <div className="grid gap-4 md:grid-cols-2">
          <Section title="Overdue" rows={board.overdue} testId="board-overdue" />
          <Section title="Due in the next 3 days" rows={board.dueSoon} testId="board-soon" />
          <Section title="Blocked" rows={board.blocked} testId="board-blocked" />
          <Section title="Waiting for client input" rows={board.awaitingClient} testId="board-client" />
          <Section title="Over planned hours" rows={board.overHours} testId="board-hours" />
          <Section title="Unassigned" rows={board.unassigned} testId="board-unassigned" />
        </div>
      )}
    </>
  );
}
