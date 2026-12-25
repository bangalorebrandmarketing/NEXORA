"use client";
import { useState } from "react";
import * as A from "@/app/(app)/work/actions";
import { ASSIGNEE_STATUSES, CATEGORIES, CATEGORY_LABELS, PRIORITIES, TASK_STATUSES } from "@/server/delivery/schemas";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Msg, f, formObj, useAction } from "@/components/sales/sales-forms";

const label = (s: string) => s.replace(/_/g, " ");
type Opt = { id: string; label: string };

export function TaskStatusControl({ id, status, team }: { id: string; status: string; team: boolean }) {
  const { pending, error, run } = useAction();
  const [next, setNext] = useState(status);
  const options = team ? TASK_STATUSES : ASSIGNEE_STATUSES;
  if (!team && ["done", "cancelled"].includes(status)) return null;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.taskStatusAction({ id, status: next, blocked_reason: o.blocked_reason })); }}>
      <Field label="Task status"><Select name="status_select" value={next} onChange={(e) => setNext(e.target.value)}>{options.map((s) => <option key={s} value={s}>{label(s)}</option>)}</Select></Field>
      {next === "blocked" && <Field label="What is blocking it" error={f(error, "blocked_reason")}><Input name="blocked_reason" required /></Field>}
      <Button variant="secondary" disabled={pending || next === status}>Update</Button>
      <Msg error={error} />
    </form>
  );
}

export function TaskForm({ engagementId, people, deliverables }: { engagementId: string; people: Opt[]; deliverables: Opt[] }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.createTaskAction({ ...o, engagement_id: engagementId }), () => form.reset()); }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Task title" error={f(error, "title")}><Input name="title" required /></Field>
        <Field label="Assignee"><Select name="assignee_id"><option value="">Unassigned</option>{people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
        <Field label="For deliverable"><Select name="deliverable_id"><option value="">—</option>{deliverables.map((d) => <option key={d.id} value={d.id}>{d.label}</option>)}</Select></Field>
        <Field label="Priority"><Select name="priority" defaultValue="normal">{PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}</Select></Field>
        <Field label="Task due date" error={f(error, "due_date")}><Input type="date" name="due_date" /></Field>
        <Field label="Planned hours"><Input type="number" step="0.5" min={0} name="planned_hours" defaultValue={0} /></Field>
      </div>
      <Field label="Task acceptance criteria"><Input name="acceptance" /></Field>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add task</Button>
    </form>
  );
}

export function TaskEdit({ id, engagementId, assignee, due, hours, people }: { id: string; engagementId: string; assignee: string | null; due: string | null; hours: string; people: Opt[] }) {
  const { pending, error, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.updateTaskAction({ ...o, id, engagement_id: engagementId })); }}>
      <Field label="Assign to"><Select name="assignee_id" defaultValue={assignee ?? ""}><option value="">Unassigned</option>{people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
      <Field label="Due"><Input type="date" name="due_date" defaultValue={due ?? ""} /></Field>
      <Field label="Planned h"><Input type="number" step="0.5" min={0} name="planned_hours" defaultValue={hours} className="w-24" /></Field>
      <Button variant="ghost" disabled={pending}>Save</Button>
      <Msg error={error} />
    </form>
  );
}

export function DependencyForm({ engagementId, taskId, options }: { engagementId: string; taskId: string; options: Opt[] }) {
  const { pending, error, run } = useAction();
  if (!options.length) return null;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.addDependencyAction({ engagement_id: engagementId, task_id: taskId, depends_on_id: o.depends_on_id })); }}>
      <Field label="Depends on"><Select name="depends_on_id">{options.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select></Field>
      <Button variant="ghost" disabled={pending}>Add dependency</Button>
      <Msg error={error} />
    </form>
  );
}

export function GenerateTasksForm({ engagementId, periods }: { engagementId: string; periods?: Opt[] }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.generateTasksAction({ engagement_id: engagementId, period_id: o.period_id ?? "" }), undefined, "Tasks generated from the service templates."); }}>
      {periods && <Field label="Period"><Select name="period_id">{periods.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>}
      <Button variant="secondary" disabled={pending}>Generate tasks from services</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function ManagerForm({ engagementId, current, people }: { engagementId: string; current: string | null; people: Opt[] }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.setManagerAction({ engagement_id: engagementId, manager_id: o.manager_id }), undefined, "Saved."); }}>
      <Field label="Project manager"><Select name="manager_id" defaultValue={current ?? ""}><option value="">Not set</option>{people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
      <Button variant="ghost" disabled={pending}>Save</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function TimesheetForm({ tasks }: { tasks: Opt[] }) {
  const { pending, error, run } = useAction();
  const [taskId, setTaskId] = useState("");
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addEntryAction({ ...o, task_id: taskId, category: taskId ? "client_delivery" : o.category }), () => { form.reset(); setTaskId(""); }); }}>
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label="Date" error={f(error, "work_date")}><Input type="date" name="work_date" required /></Field>
        <Field label="Hours" error={f(error, "hours")}><Input type="number" step="0.25" min={0.25} max={16} name="hours" required /></Field>
        <Field label="Task" error={f(error, "task_id")}><Select name="task_select" value={taskId} onChange={(e) => setTaskId(e.target.value)}><option value="">No task (non-client time)</option>{tasks.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select></Field>
        {!taskId && <Field label="Category"><Select name="category">{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}</Select></Field>}
      </div>
      <Field label="What you did"><Input name="note" /></Field>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add time</Button>
    </form>
  );
}

export function SubmitTimesheetButton({ ids }: { ids: string[] }) {
  const { pending, error, done, run } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" disabled={pending || ids.length === 0} onClick={() => run(() => A.submitEntriesAction({ ids }), undefined, "Submitted for approval.")}>Submit {ids.length} entr{ids.length === 1 ? "y" : "ies"} for approval</Button>
      <Msg error={error} done={done} />
    </span>
  );
}

export function EntryDecision({ id, contract, hours }: { id: string; contract: boolean; hours: string }) {
  const { pending, error, run } = useAction();
  const [approve, setApprove] = useState(true);
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.decideEntryAction({ id, approve, note: o.note, payable_hours: o.payable_hours ?? "" })); }}>
      {contract && <Field label="Payable hours" hint="Up to the hours worked"><Input type="number" step="0.25" min={0} max={hours} name="payable_hours" defaultValue={hours} className="w-24" /></Field>}
      <Field label="Note"><Input name="note" placeholder="Required to reject" /></Field>
      <Button type="submit" disabled={pending} onClick={() => setApprove(true)}>Approve</Button>
      <Button type="submit" variant="secondary" disabled={pending} onClick={() => setApprove(false)}>Reject</Button>
      <Msg error={error} />
    </form>
  );
}

export function ManpowerForm({ profiles }: { profiles: Opt[] }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addManpowerAction(o), () => form.reset()); }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Full name" error={f(error, "full_name")}><Input name="full_name" required /></Field>
        <Field label="Type"><Select name="kind"><option value="salaried">Salaried employee</option><option value="contract">Hourly / contract</option></Select></Field>
        <Field label="Role" hint="Matches a role in the cost rates, e.g. Designer"><Input name="role_label" /></Field>
        <Field label="Skills" hint="Comma separated"><Input name="skills" /></Field>
        <Field label="Weekly capacity (hours)"><Input type="number" min={0} max={80} name="weekly_capacity_hours" defaultValue={40} /></Field>
        <Field label="Login"><Select name="profile_id"><option value="">No login</option>{profiles.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
      </div>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add team member</Button>
    </form>
  );
}

export function CostForm({ manpowerId, kind, c }: { manpowerId: string; kind: string; c?: { monthly_cost: string | null; productive_hours_per_month: string | null; hourly_rate: string | null } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.saveCostAction({ ...o, manpower_id: manpowerId }), undefined, "Saved."); }}>
      {kind === "salaried" ? <>
        <Field label="Monthly cost (INR)"><Input type="number" min={0} name="monthly_cost" defaultValue={c?.monthly_cost ?? ""} className="w-32" /></Field>
        <Field label="Productive hours / month"><Input type="number" min={1} name="productive_hours_per_month" defaultValue={c?.productive_hours_per_month ?? ""} className="w-28" /></Field>
      </> : <Field label="Hourly rate (INR)"><Input type="number" min={0} name="hourly_rate" defaultValue={c?.hourly_rate ?? ""} className="w-28" /></Field>}
      <Button variant="ghost" disabled={pending}>Save cost</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function LeaveForm({ people }: { people: Opt[] }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.requestLeaveAction(o), () => form.reset()); }}>
      <div className="grid gap-2 sm:grid-cols-4">
        <Field label="Team member"><Select name="manpower_id">{people.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}</Select></Field>
        <Field label="From"><Input type="date" name="start_date" required /></Field>
        <Field label="To" error={f(error, "end_date")}><Input type="date" name="end_date" required /></Field>
        <Field label="Leave type"><Select name="kind"><option value="leave">Leave</option><option value="sick">Sick</option><option value="holiday">Holiday</option><option value="other">Other</option></Select></Field>
      </div>
      <Field label="Leave note"><Textarea name="note" rows={1} /></Field>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Record leave</Button>
    </form>
  );
}
