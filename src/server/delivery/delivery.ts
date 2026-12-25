import "server-only";
import type { z } from "zod";
import { AppError } from "@/lib/result";
import { require, requireStaff, unwrap, type Ctx } from "@/server/context";
import type { leaveSchema, manpowerCostSchema, manpowerSchema, taskSchema, taskStatusSchema, taskUpdateSchema, timesheetDecisionSchema, timesheetSchema } from "./schemas";

export interface TaskRow {
  id: string; engagement_id: string; deliverable_id: string | null; title: string; role_label: string | null; assignee_id: string | null; priority: string;
  planned_start: string | null; due_date: string | null; status: string; blocked_reason: string | null; acceptance: string | null; planned_hours: string; completed_at: string | null;
}
export interface MyTask { id: string; title: string; status: string; priority: string; due_date: string | null; planned_hours: string; actual_hours: string; blocked_reason: string | null; acceptance: string | null; engagement_title: string; client_name: string; deliverable_title: string | null }
export interface ManpowerRow { id: string; profile_id: string | null; full_name: string; kind: string; role_label: string | null; skills: string[]; weekly_capacity_hours: string; status: string }

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // IST date

// Tasks ------------------------------------------------------------------------
export async function engagementTasks(ctx: Ctx, engagementId: string) {
  requireStaff(ctx);
  const [tasks, hours, deps] = await Promise.all([
    ctx.supabase.from("tasks").select("id,engagement_id,deliverable_id,title,role_label,assignee_id,priority,planned_start,due_date,status,blocked_reason,acceptance,planned_hours,completed_at").eq("engagement_id", engagementId).order("due_date", { nullsFirst: false }).order("title"),
    ctx.supabase.from("task_hours").select("task_id,actual_hours").eq("engagement_id", engagementId),
    ctx.supabase.from("task_dependencies").select("task_id,depends_on_id"),
  ]);
  const h = new Map((unwrap(hours) as { task_id: string; actual_hours: string }[]).map((r) => [r.task_id, r.actual_hours]));
  const rows = unwrap(tasks) as TaskRow[];
  const ids = new Set(rows.map((r) => r.id));
  return { tasks: rows.map((t) => ({ ...t, actual_hours: h.get(t.id) ?? "0" })), deps: (unwrap(deps) as { task_id: string; depends_on_id: string }[]).filter((d) => ids.has(d.task_id)) };
}

export async function generateTasks(ctx: Ctx, engagementId: string, periodId: string | null) {
  require(ctx, "tasks.write");
  return { created: unwrap(await ctx.supabase.rpc("generate_tasks", { p_engagement: engagementId, p_period: periodId })) as number };
}
export async function createTask(ctx: Ctx, d: z.infer<typeof taskSchema>) {
  require(ctx, "tasks.write");
  return unwrap(await ctx.supabase.from("tasks").insert({ ...d, owner_id: ctx.user.id, created_by: ctx.user.id }).select("id").single()) as { id: string };
}
export async function updateTask(ctx: Ctx, d: z.infer<typeof taskUpdateSchema>) {
  require(ctx, "tasks.write");
  const { id, engagement_id: _e, ...rest } = d;
  void _e;
  unwrap(await ctx.supabase.from("tasks").update(rest).eq("id", id).select("id").single());
}
export async function setTaskStatus(ctx: Ctx, d: z.infer<typeof taskStatusSchema>) {
  requireStaff(ctx);
  const row = unwrap(await ctx.supabase.from("tasks").update({ status: d.status, blocked_reason: d.blocked_reason ?? null }).eq("id", d.id).select("id,engagement_id").maybeSingle()) as { id: string; engagement_id: string } | null;
  if (!row) throw new AppError("not_found", "Task not found.");
  return row;
}
export async function addDependency(ctx: Ctx, taskId: string, dependsOn: string) {
  require(ctx, "tasks.write");
  unwrap(await ctx.supabase.from("task_dependencies").insert({ task_id: taskId, depends_on_id: dependsOn }));
}
export async function removeDependency(ctx: Ctx, taskId: string, dependsOn: string) {
  require(ctx, "tasks.write");
  unwrap(await ctx.supabase.from("task_dependencies").delete().eq("task_id", taskId).eq("depends_on_id", dependsOn));
}
export async function setEngagementManager(ctx: Ctx, engagementId: string, managerId: string | null) {
  require(ctx, "engagements.write");
  unwrap(await ctx.supabase.from("engagements").update({ manager_id: managerId }).eq("id", engagementId).select("id").single());
}
export async function costSummary(ctx: Ctx, engagementId: string) {
  if (!ctx.user.permissions.has("people.costs") && !ctx.user.permissions.has("pricing.internal")) return null;
  return unwrap(await ctx.supabase.rpc("engagement_cost_summary", { p_engagement: engagementId })) as
    { planned_hours: number; approved_hours: number; cost: number; missing_rates: string[]; people: { name: string; kind: string; hours: number; rate: number | null; cost: number | null }[] };
}

export async function myTasks(ctx: Ctx) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.rpc("my_tasks")) as MyTask[];
}

/** Team board (tasks.read_all): due soon, overdue, blocked, awaiting client, over planned hours. */
export async function teamBoard(ctx: Ctx) {
  require(ctx, "tasks.read_all");
  const rows = unwrap(await ctx.supabase.from("tasks").select("id,engagement_id,title,status,due_date,planned_hours,assignee_id,blocked_reason,engagements(title,clients(display_name))").not("status", "in", "(done,cancelled)").order("due_date", { nullsFirst: false }).limit(1000)) as unknown as
    (Pick<TaskRow, "id" | "engagement_id" | "title" | "status" | "due_date" | "planned_hours" | "assignee_id" | "blocked_reason"> & { engagements: { title: string; clients: { display_name: string } | null } | null })[];
  const hours = rows.length ? (unwrap(await ctx.supabase.from("task_hours").select("task_id,actual_hours").in("task_id", rows.map((r) => r.id))) as { task_id: string; actual_hours: string }[]) : [];
  const h = new Map(hours.map((r) => [r.task_id, Number(r.actual_hours)]));
  const people = unwrap(await ctx.supabase.from("manpower").select("id,full_name")) as { id: string; full_name: string }[];
  const t = today();
  const soon = new Date(Date.parse(t) + 3 * 86400_000).toISOString().slice(0, 10);
  const all = rows.map((r) => ({ ...r, actual_hours: h.get(r.id) ?? 0, assignee: people.find((p) => p.id === r.assignee_id)?.full_name ?? null }));
  return {
    overdue: all.filter((r) => r.due_date && r.due_date < t),
    dueSoon: all.filter((r) => r.due_date && r.due_date >= t && r.due_date <= soon),
    blocked: all.filter((r) => r.status === "blocked"),
    awaitingClient: all.filter((r) => r.status === "awaiting_client"),
    overHours: all.filter((r) => Number(r.planned_hours) > 0 && r.actual_hours > Number(r.planned_hours)),
    unassigned: all.filter((r) => !r.assignee_id),
  };
}

// People -----------------------------------------------------------------------
export async function listManpower(ctx: Ctx) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("manpower").select("id,profile_id,full_name,kind,role_label,skills,weekly_capacity_hours,status").order("full_name")) as ManpowerRow[];
}
export async function peopleOverview(ctx: Ctx) {
  require(ctx, "people.read");
  const [people, leave, costs, profiles] = await Promise.all([
    listManpower(ctx),
    ctx.supabase.from("leave_records").select("id,manpower_id,start_date,end_date,kind,note,status").gte("end_date", today()).order("start_date"),
    ctx.user.permissions.has("people.costs") ? ctx.supabase.from("manpower_costs").select("manpower_id,monthly_cost,productive_hours_per_month,hourly_rate") : Promise.resolve({ data: [], error: null }),
    ctx.user.permissions.has("users.read") ? ctx.supabase.from("profiles").select("id,full_name,email").eq("user_type", "staff").eq("status", "active").order("full_name") : Promise.resolve({ data: [], error: null }),
  ]);
  // Planned load: open task hours per assignee.
  const tasks = unwrap(await ctx.supabase.from("tasks").select("assignee_id,planned_hours").not("status", "in", "(done,cancelled)").not("assignee_id", "is", null)) as { assignee_id: string; planned_hours: string }[];
  const load = new Map<string, number>();
  tasks.forEach((t) => load.set(t.assignee_id, (load.get(t.assignee_id) ?? 0) + Number(t.planned_hours)));
  return {
    people: people.map((p) => ({ ...p, open_planned_hours: load.get(p.id) ?? 0 })),
    leave: unwrap(leave) as { id: string; manpower_id: string; start_date: string; end_date: string; kind: string; note: string | null; status: string }[],
    costs: unwrap(costs) as { manpower_id: string; monthly_cost: string | null; productive_hours_per_month: string | null; hourly_rate: string | null }[],
    profiles: unwrap(profiles) as { id: string; full_name: string; email: string }[],
  };
}
export async function addManpower(ctx: Ctx, d: z.infer<typeof manpowerSchema>) {
  require(ctx, "people.write");
  return unwrap(await ctx.supabase.from("manpower").insert(d).select("id").single()) as { id: string };
}
export async function saveCost(ctx: Ctx, d: z.infer<typeof manpowerCostSchema>) {
  require(ctx, "people.costs");
  unwrap(await ctx.supabase.from("manpower_costs").upsert({ ...d, updated_by: ctx.user.id, updated_at: new Date().toISOString() }));
}
export async function requestLeave(ctx: Ctx, d: z.infer<typeof leaveSchema>) {
  requireStaff(ctx);
  return unwrap(await ctx.supabase.from("leave_records").insert(d).select("id").single()) as { id: string };
}
export async function decideLeave(ctx: Ctx, id: string, approve: boolean) {
  require(ctx, "people.write");
  unwrap(await ctx.supabase.from("leave_records").update({ status: approve ? "approved" : "rejected", decided_by: ctx.user.id }).eq("id", id).select("id").single());
}

// Timesheets -------------------------------------------------------------------
export interface EntryRow { id: string; manpower_id: string; work_date: string; hours: string; category: string; task_id: string | null; engagement_id: string | null; note: string | null; status: string; decision_note: string | null }
export async function myTimesheet(ctx: Ctx) {
  require(ctx, "timesheets.write_own");
  const me = unwrap(await ctx.supabase.from("manpower").select("id,full_name,kind").eq("profile_id", ctx.user.id).maybeSingle()) as { id: string; full_name: string; kind: string } | null;
  if (!me) return { me: null, entries: [] as EntryRow[] };
  const since = new Date(Date.parse(today()) - 21 * 86400_000).toISOString().slice(0, 10);
  const entries = unwrap(await ctx.supabase.from("timesheet_entries").select("id,manpower_id,work_date,hours,category,task_id,engagement_id,note,status,decision_note").eq("manpower_id", me.id).gte("work_date", since).order("work_date", { ascending: false })) as EntryRow[];
  return { me, entries };
}
export async function addEntry(ctx: Ctx, d: z.infer<typeof timesheetSchema>) {
  require(ctx, "timesheets.write_own");
  const me = unwrap(await ctx.supabase.from("manpower").select("id").eq("profile_id", ctx.user.id).maybeSingle()) as { id: string } | null;
  if (!me) throw new AppError("forbidden", "Your login is not linked to a team member yet. Ask an admin to link it in People.");
  return unwrap(await ctx.supabase.from("timesheet_entries").insert({ ...d, manpower_id: me.id }).select("id").single()) as { id: string };
}
export async function submitEntries(ctx: Ctx, ids: string[]) {
  require(ctx, "timesheets.write_own");
  unwrap(await ctx.supabase.from("timesheet_entries").update({ status: "submitted" }).in("id", ids).in("status", ["draft", "rejected"]).select("id"));
}
export async function deleteEntry(ctx: Ctx, id: string) {
  require(ctx, "timesheets.write_own");
  unwrap(await ctx.supabase.from("timesheet_entries").delete().eq("id", id).select("id").single());
}
export async function approvalQueue(ctx: Ctx) {
  require(ctx, "timesheets.approve");
  const rows = unwrap(await ctx.supabase.from("timesheet_entries").select("id,manpower_id,work_date,hours,category,task_id,engagement_id,note,status,decision_note").eq("status", "submitted").order("work_date")) as EntryRow[];
  const people = unwrap(await ctx.supabase.from("manpower").select("id,full_name,kind,profile_id")) as { id: string; full_name: string; kind: string; profile_id: string | null }[];
  const taskIds = [...new Set(rows.map((r) => r.task_id).filter(Boolean))] as string[];
  const tasks = taskIds.length ? (unwrap(await ctx.supabase.from("tasks").select("id,title").in("id", taskIds)) as { id: string; title: string }[]) : [];
  return rows.map((r) => {
    const p = people.find((x) => x.id === r.manpower_id);
    return { ...r, person: p?.full_name ?? "—", kind: p?.kind ?? "salaried", own: p?.profile_id === ctx.user.id, task: tasks.find((t) => t.id === r.task_id)?.title ?? null };
  });
}
export async function decideEntry(ctx: Ctx, d: z.infer<typeof timesheetDecisionSchema>) {
  require(ctx, "timesheets.approve");
  unwrap(await ctx.supabase.rpc("decide_timesheet", { p_id: d.id, p_approve: d.approve, p_note: d.note, p_payable_hours: d.payable_hours }));
}
