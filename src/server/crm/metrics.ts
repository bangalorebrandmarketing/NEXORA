import { requireStaff, unwrap, type Ctx } from "@/server/context";
import { rangeWindow } from "./leads";

/** Overview numbers, all counted from stored records (actual values, not estimates). */
export async function crmOverview(ctx: Ctx, now = new Date()) {
  requireStaff(ctx);
  const today = rangeWindow("today", now);
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const count = async (q: PromiseLike<{ count: number | null; error: { code?: string; message: string } | null }>) => {
    const r = await q;
    if (r.error) unwrap({ data: null, error: r.error });
    return r.count ?? 0;
  };
  const head = { count: "exact" as const, head: true };
  const [unassignedNew, dueToday, overdue, qualifiedThisMonth, openLeads] = await Promise.all([
    count(ctx.supabase.from("leads").select("id", head).eq("status", "new").is("owner_id", null).is("merged_into_id", null)),
    count(ctx.supabase.from("followups").select("id", head).eq("status", "open").eq("assigned_to", ctx.user.id)
      .gte("due_at", today.from!.toISOString()).lt("due_at", today.to!.toISOString())),
    count(ctx.supabase.from("followups").select("id", head).eq("status", "open").eq("assigned_to", ctx.user.id).lt("due_at", now.toISOString())),
    count(ctx.supabase.from("leads").select("id", head).gte("qualified_at", monthStart.toISOString())),
    count(ctx.supabase.from("leads").select("id", head).not("status", "in", "(lost,archived,converted)").is("merged_into_id", null)),
  ]);
  const since = new Date(now.getTime() - 30 * 86_400_000).toISOString();
  const recent = unwrap(
    await ctx.supabase.from("leads").select("original_source,status").gte("captured_at", since).is("merged_into_id", null).limit(5000),
  ) as { original_source: string; status: string }[];
  const bySource = new Map<string, number>();
  const byStatus = new Map<string, number>();
  for (const r of recent) {
    bySource.set(r.original_source, (bySource.get(r.original_source) ?? 0) + 1);
    byStatus.set(r.status, (byStatus.get(r.status) ?? 0) + 1);
  }
  return {
    unassignedNew, dueToday, overdue, qualifiedThisMonth, openLeads,
    last30BySource: [...bySource.entries()].map(([source, leads]) => ({ source, leads })).sort((a, b) => b.leads - a.leads),
    last30ByStatus: [...byStatus.entries()].map(([status, leads]) => ({ status, leads })),
    last30Total: recent.length,
  };
}
