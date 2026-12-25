import { requireStaffPage } from "@/server/auth/session";
import { listLeads } from "@/server/crm/leads";
import { STATUS_LABELS, LEAD_STATUSES } from "@/server/crm/schemas";
import { unwrap } from "@/server/context";
import { Badge, Empty, Input, LinkButton, PageHeader, Select, Button } from "@/components/ui";
import { fmtDateTime, humanize } from "@/lib/format";

export const metadata = { title: "Lead inbox" };

export default async function LeadsPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const ctx = await requireStaffPage("leads.read_assigned");
  const sp = await searchParams;
  const filters = {
    status: sp.status || undefined, source: sp.source || undefined, q: sp.q || undefined,
    owner: (["me", "unassigned", "all"].includes(sp.owner ?? "") ? sp.owner : "all") as "me" | "unassigned" | "all",
    view: (["active", "lost", "archived", "all"].includes(sp.view ?? "") ? sp.view : "active") as "active" | "lost" | "archived" | "all",
    page: Number(sp.page ?? 1) || 1,
  };
  const [{ rows, total, page, pageSize }, sources] = await Promise.all([
    listLeads(ctx, filters),
    ctx.supabase.from("lead_sources").select("code,name").order("sort_order").then(unwrap) as Promise<{ code: string; name: string }[]>,
  ]);
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const qs = (p: number) => "?" + new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v)) as Record<string, string>, page: String(p) }).toString();
  return (
    <>
      <PageHeader title="Lead inbox" description={`${total} lead${total === 1 ? "" : "s"}. Sorted by priority, then newest.`}
        actions={<>
          {ctx.user.permissions.has("leads.import") && <LinkButton href="/leads/import">Import</LinkButton>}
          {ctx.user.permissions.has("leads.write") && <LinkButton href="/leads/new" variant="primary">New lead</LinkButton>}
        </>} />
      <form className="mb-4 grid grid-cols-2 gap-2 md:grid-cols-6" method="get">
        <Input name="q" placeholder="Search name, company, phone, email" defaultValue={sp.q} className="col-span-2" aria-label="Search" />
        <Select name="view" defaultValue={filters.view} aria-label="View">
          <option value="active">Active</option><option value="lost">Lost</option><option value="archived">Archived</option><option value="all">All</option>
        </Select>
        <Select name="status" defaultValue={sp.status ?? ""} aria-label="Status">
          <option value="">Any status</option>
          {LEAD_STATUSES.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </Select>
        <Select name="source" defaultValue={sp.source ?? ""} aria-label="Source">
          <option value="">Any source</option>
          {sources.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
        </Select>
        <div className="flex gap-2">
          <Select name="owner" defaultValue={filters.owner} aria-label="Owner">
            <option value="all">Anyone</option><option value="me">Mine</option><option value="unassigned">Unassigned</option>
          </Select>
          <Button type="submit" variant="secondary">Filter</Button>
        </div>
      </form>
      {rows.length === 0 ? (
        <Empty title="No leads match these filters." />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-line bg-white">
          <table className="w-full text-sm">
            <thead className="bg-blush text-left text-xs uppercase tracking-wide text-muted">
              <tr><th className="px-3 py-2">Lead</th><th className="px-3 py-2">Source</th><th className="px-3 py-2">P</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Next follow-up</th><th className="px-3 py-2">Captured</th></tr>
            </thead>
            <tbody>
              {rows.map((l) => (
                <tr key={l.id} className="border-t border-line hover:bg-ivory">
                  <td className="px-3 py-2">
                    <a href={`/leads/${l.id}`} className="font-medium underline-offset-2 hover:underline">{l.contact_name || l.company_name || l.phone_e164 || l.email}</a>
                    <div className="text-xs text-muted">{[l.company_name && l.contact_name ? l.company_name : null, l.phone_e164 ?? l.phone_raw, l.email].filter(Boolean).join(" · ")}</div>
                  </td>
                  <td className="px-3 py-2">{humanize(l.original_source)}{l.campaign_name ? <div className="text-xs text-muted">{l.campaign_name}</div> : null}</td>
                  <td className="px-3 py-2">{l.priority}</td>
                  <td className="px-3 py-2"><Badge tone={l.status === "qualified" ? "good" : l.status === "lost" ? "bad" : "neutral"}>{STATUS_LABELS[l.status]}</Badge>{!l.owner_id && <div className="mt-1 text-xs text-brand-orange">Unassigned</div>}</td>
                  <td className="px-3 py-2">{l.next_followup_at ? <span className={new Date(l.next_followup_at) < new Date() ? "text-brand-pink" : ""}>{fmtDateTime(l.next_followup_at)}</span> : "—"}</td>
                  <td className="px-3 py-2 text-muted">{fmtDateTime(l.captured_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between text-sm">
          {page > 1 ? <a className="underline" href={qs(page - 1)}>Previous</a> : <span />}
          <span className="text-muted">Page {page} of {pages}</span>
          {page < pages ? <a className="underline" href={qs(page + 1)}>Next</a> : <span />}
        </div>
      )}
    </>
  );
}
