import { requireStaffPage } from "@/server/auth/session";
import { unwrap } from "@/server/context";
import { PageHeader, Card } from "@/components/ui";
import { ImportWizard } from "@/components/crm/import-wizard";
import { BulkImport } from "@/components/crm/bulk-import";
import { fmtDateTime } from "@/lib/format";

export const metadata = { title: "Import leads" };

export default async function ImportPage() {
  const ctx = await requireStaffPage("leads.import");
  const [sources, batches] = await Promise.all([
    ctx.supabase.from("lead_sources").select("code,name").eq("active", true).order("sort_order").then(unwrap) as Promise<{ code: string; name: string }[]>,
    ctx.supabase.from("lead_import_batches").select("id,file_name,status,total_rows,created_count,updated_count,skipped_count,error_count,created_at").order("created_at", { ascending: false }).limit(10).then(unwrap) as Promise<{ id: string; file_name: string; status: string; total_rows: number; created_count: number; updated_count: number; skipped_count: number; error_count: number; created_at: string }[]>,
  ]);
  return (
    <>
      <PageHeader title="Import leads" description="Big lists: drop in any number of files or a whole folder; they are ranked (Karnataka first, then capital of 10 lakh or more, biggest first) and imported in parts. One small file with your own column choices: use the step-by-step import below." />
      <BulkImport sources={sources} />
      <h2 className="mb-2 mt-8 font-display text-lg font-semibold">Step-by-step import (one file, up to 5 MB, you pick the columns)</h2>
      <ImportWizard sources={sources} />
      {batches.length > 0 && (
        <Card className="mt-6">
          <h2 className="mb-2 font-display text-lg font-semibold">Recent imports</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted"><tr><th className="py-1">File</th><th>Status</th><th>Rows</th><th>Created / updated / skipped / errors</th><th>When</th></tr></thead>
            <tbody>{batches.map((b) => (
              <tr key={b.id} className="border-t border-line"><td className="py-1">{b.file_name}</td><td>{b.status}</td><td>{b.total_rows}</td><td>{b.created_count} / {b.updated_count} / {b.skipped_count} / {b.error_count}</td><td>{fmtDateTime(b.created_at)}</td></tr>
            ))}</tbody>
          </table>
        </Card>
      )}
    </>
  );
}
