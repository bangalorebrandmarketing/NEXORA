"use server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { runAction } from "@/server/action";
import * as d from "@/server/delivery/delivery";
import { leaveSchema, manpowerCostSchema, manpowerSchema, taskSchema, taskStatusSchema, taskUpdateSchema, timesheetDecisionSchema, timesheetSchema } from "@/server/delivery/schemas";

const id = z.uuid();
const ePath = (eid: string) => revalidatePath(`/engagements/${eid}`);

export async function generateTasksAction(input: unknown) {
  return runAction(z.object({ engagement_id: id, period_id: z.union([id, z.literal("")]).optional().transform((v) => v || null) }), input,
    async (ctx, x) => { const r = await d.generateTasks(ctx, x.engagement_id, x.period_id); ePath(x.engagement_id); return r; });
}
export async function createTaskAction(input: unknown) {
  return runAction(taskSchema, input, async (ctx, x) => { const r = await d.createTask(ctx, x); ePath(x.engagement_id); return r; });
}
export async function updateTaskAction(input: unknown) {
  return runAction(taskUpdateSchema, input, async (ctx, x) => { await d.updateTask(ctx, x); ePath(x.engagement_id); return { id: x.id }; });
}
export async function taskStatusAction(input: unknown) {
  return runAction(taskStatusSchema, input, async (ctx, x) => { const r = await d.setTaskStatus(ctx, x); ePath(r.engagement_id); revalidatePath("/work"); return { id: r.id }; });
}
export async function addDependencyAction(input: unknown) {
  return runAction(z.object({ engagement_id: id, task_id: id, depends_on_id: id }), input, async (ctx, x) => { await d.addDependency(ctx, x.task_id, x.depends_on_id); ePath(x.engagement_id); return { id: x.task_id }; });
}
export async function removeDependencyAction(input: unknown) {
  return runAction(z.object({ engagement_id: id, task_id: id, depends_on_id: id }), input, async (ctx, x) => { await d.removeDependency(ctx, x.task_id, x.depends_on_id); ePath(x.engagement_id); return { id: x.task_id }; });
}
export async function setManagerAction(input: unknown) {
  return runAction(z.object({ engagement_id: id, manager_id: z.union([id, z.literal("")]).transform((v) => v || null) }), input,
    async (ctx, x) => { await d.setEngagementManager(ctx, x.engagement_id, x.manager_id); ePath(x.engagement_id); return { id: x.engagement_id }; });
}
export async function addManpowerAction(input: unknown) {
  return runAction(manpowerSchema, input, async (ctx, x) => { const r = await d.addManpower(ctx, x); revalidatePath("/people"); return r; });
}
export async function saveCostAction(input: unknown) {
  return runAction(manpowerCostSchema, input, async (ctx, x) => { await d.saveCost(ctx, x); revalidatePath("/people"); return { id: x.manpower_id }; });
}
export async function requestLeaveAction(input: unknown) {
  return runAction(leaveSchema, input, async (ctx, x) => { const r = await d.requestLeave(ctx, x); revalidatePath("/people"); return r; });
}
export async function decideLeaveAction(input: unknown) {
  return runAction(z.object({ id, approve: z.boolean() }), input, async (ctx, x) => { await d.decideLeave(ctx, x.id, x.approve); revalidatePath("/people"); return { id: x.id }; });
}
export async function addEntryAction(input: unknown) {
  return runAction(timesheetSchema, input, async (ctx, x) => { const r = await d.addEntry(ctx, x); revalidatePath("/timesheets"); return r; });
}
export async function submitEntriesAction(input: unknown) {
  return runAction(z.object({ ids: z.array(id).min(1).max(200) }), input, async (ctx, x) => { await d.submitEntries(ctx, x.ids); revalidatePath("/timesheets"); return { count: x.ids.length }; });
}
export async function deleteEntryAction(input: unknown) {
  return runAction(z.object({ id }), input, async (ctx, x) => { await d.deleteEntry(ctx, x.id); revalidatePath("/timesheets"); return { id: x.id }; });
}
export async function decideEntryAction(input: unknown) {
  return runAction(timesheetDecisionSchema, input, async (ctx, x) => { await d.decideEntry(ctx, x); revalidatePath("/timesheets"); return { id: x.id }; });
}
