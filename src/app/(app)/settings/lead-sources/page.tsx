import { requireStaffPage } from "@/server/auth/session";
import { unwrap } from "@/server/context";
import { Card, PageHeader } from "@/components/ui";
import { LeadSourceRow } from "@/components/settings";

export const metadata = { title: "Lead sources" };
export default async function LeadSourcesPage() {
  const ctx = await requireStaffPage("settings.manage");
  const sources = unwrap(await ctx.supabase.from("lead_sources").select("code,name,default_priority,capture_method,active").order("sort_order")) as { code: string; name: string; default_priority: number; capture_method: string; active: boolean }[];
  return (
    <>
      <PageHeader title="Lead sources" description="Default priority applies to new leads only (1 is highest). It never changes a lead's original source." />
      <Card>
        <ul className="divide-y divide-line">{sources.map((s) => (
          <li key={s.code} className="flex flex-wrap items-center justify-between gap-3 py-3">
            <div><p className="font-medium">{s.name}</p><p className="text-xs text-muted">{s.capture_method}</p></div>
            <LeadSourceRow code={s.code} priority={s.default_priority} active={s.active} />
          </li>
        ))}</ul>
      </Card>
    </>
  );
}
