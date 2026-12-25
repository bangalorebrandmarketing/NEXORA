import { requireStaffPage } from "@/server/auth/session";
import { unwrap } from "@/server/context";
import { Input, PageHeader, Button } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";

export const metadata = { title: "Audit log" };
export default async function AuditPage({ searchParams }: { searchParams: Promise<{ entity?: string; action?: string; page?: string }> }) {
  const ctx = await requireStaffPage("audit.read");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page ?? 1) || 1);
  let q = ctx.supabase.from("audit_logs").select("id,occurred_at,actor_id,action,entity_type,entity_id,request_id,summary").order("occurred_at", { ascending: false }).range((page - 1) * 50, page * 50 - 1);
  if (sp.entity) q = q.eq("entity_type", sp.entity);
  if (sp.action) q = q.ilike("action", `%${sp.action.replace(/[%_]/g, "")}%`);
  const rows = unwrap(await q) as { id: number; occurred_at: string; actor_id: string | null; action: string; entity_type: string; entity_id: string | null; request_id: string | null; summary: Record<string, unknown> }[];
  const people = unwrap(await ctx.supabase.from("profiles").select("id,full_name,email")) as { id: string; full_name: string; email: string }[];
  const who = (id: string | null) => (id ? people.find((p) => p.id === id)?.full_name || people.find((p) => p.id === id)?.email || id.slice(0, 8) : "System");
  return (
    <>
      <PageHeader title="Audit log" description="Append-only. Passwords and tokens are never recorded." />
      <form className="mb-4 flex gap-2" method="get">
        <Input name="entity" placeholder="Entity (e.g. leads)" defaultValue={sp.entity} className="max-w-48" />
        <Input name="action" placeholder="Action contains" defaultValue={sp.action} className="max-w-48" />
        <Button variant="secondary" type="submit">Filter</Button>
      </form>
      <div className="overflow-x-auto rounded-lg border border-line bg-white">
        <table className="w-full text-xs">
          <thead className="bg-blush text-left text-muted"><tr><th className="px-3 py-2">When</th><th className="px-3 py-2">Who</th><th className="px-3 py-2">Action</th><th className="px-3 py-2">Entity</th><th className="px-3 py-2">Summary</th></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className="border-t border-line align-top">
              <td className="whitespace-nowrap px-3 py-1">{fmtDateTime(r.occurred_at)}</td>
              <td className="px-3 py-1">{who(r.actor_id)}</td>
              <td className="px-3 py-1">{r.action}</td>
              <td className="px-3 py-1">{r.entity_type}{r.entity_id ? ` ${r.entity_id.slice(0, 8)}` : ""}</td>
              <td className="max-w-md break-all px-3 py-1 font-mono">{JSON.stringify(r.summary)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <div className="mt-3 flex justify-between text-sm">
        {page > 1 ? <a className="underline" href={`?${new URLSearchParams({ ...sp, page: String(page - 1) } as Record<string, string>)}`}>Newer</a> : <span />}
        {rows.length === 50 && <a className="underline" href={`?${new URLSearchParams({ ...sp, page: String(page + 1) } as Record<string, string>)}`}>Older</a>}
      </div>
    </>
  );
}
