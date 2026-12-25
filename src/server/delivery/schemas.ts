import { z } from "zod";

const txt = (max: number) => z.string().trim().max(max).optional().transform((v) => (v ? v : undefined));
const optDate = z.union([z.iso.date(), z.literal("")]).optional().transform((v) => v || null);
const optUuid = z.union([z.uuid(), z.literal("")]).optional().transform((v) => v || null);
export const TASK_STATUSES = ["todo", "in_progress", "blocked", "awaiting_client", "in_review", "done", "cancelled"] as const;
export const ASSIGNEE_STATUSES = ["todo", "in_progress", "blocked", "awaiting_client", "in_review"] as const;
export const PRIORITIES = ["low", "normal", "high", "urgent"] as const;
export const CATEGORIES = ["internal", "sales_support", "training", "admin"] as const;
export const CATEGORY_LABELS: Record<string, string> = { client_delivery: "Client work", internal: "Internal", sales_support: "Sales support", training: "Training", admin: "Admin" };

export const taskSchema = z.object({
  engagement_id: z.uuid(),
  title: z.string().trim().min(1).max(300),
  deliverable_id: optUuid,
  assignee_id: optUuid,
  role_label: txt(80),
  priority: z.enum(PRIORITIES).default("normal"),
  planned_start: optDate,
  due_date: optDate,
  planned_hours: z.coerce.number().min(0).max(10000).default(0),
  acceptance: txt(2000),
});
export const taskUpdateSchema = z.object({
  id: z.uuid(),
  engagement_id: z.uuid(),
  assignee_id: optUuid.optional(),
  due_date: optDate.optional(),
  planned_hours: z.coerce.number().min(0).max(10000).optional(),
  priority: z.enum(PRIORITIES).optional(),
});
export const taskStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(TASK_STATUSES),
  blocked_reason: txt(1000),
}).refine((d) => d.status !== "blocked" || d.blocked_reason, { message: "Say what is blocking the task.", path: ["blocked_reason"] });

export const manpowerSchema = z.object({
  full_name: z.string().trim().min(1).max(200),
  kind: z.enum(["salaried", "contract"]),
  role_label: txt(80),
  skills: z.string().trim().max(1000).optional().transform((v) => (v ? v.split(",").map((x) => x.trim()).filter(Boolean) : [])),
  weekly_capacity_hours: z.coerce.number().min(0).max(80).default(40),
  profile_id: optUuid,
});
export const manpowerCostSchema = z.object({
  manpower_id: z.uuid(),
  monthly_cost: z.union([z.coerce.number().min(0), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  productive_hours_per_month: z.union([z.coerce.number().positive(), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
  hourly_rate: z.union([z.coerce.number().min(0), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
});
export const leaveSchema = z.object({
  manpower_id: z.uuid(),
  start_date: z.iso.date(),
  end_date: z.iso.date(),
  kind: z.enum(["leave", "sick", "holiday", "other"]),
  note: txt(500),
}).refine((d) => d.end_date >= d.start_date, { message: "The end date is before the start date.", path: ["end_date"] });

export const timesheetSchema = z.object({
  work_date: z.iso.date(),
  hours: z.coerce.number().positive().max(16),
  task_id: optUuid,
  category: z.enum([...CATEGORIES, "client_delivery"]).default("internal"),
  note: txt(1000),
}).refine((d) => d.task_id || d.category !== "client_delivery", { message: "Pick the task for client work.", path: ["task_id"] });
export const timesheetDecisionSchema = z.object({
  id: z.uuid(),
  approve: z.boolean(),
  note: z.string().trim().max(1000).default(""),
  payable_hours: z.union([z.coerce.number().min(0).max(16), z.literal("")]).optional().transform((v) => (v === "" || v === undefined ? null : v)),
});
