import { requireStaffPage } from "@/server/auth/session";
import { listTemplates } from "@/server/clients/clients";
import { PLACEHOLDERS } from "@/server/clients/merge";
import { TEMPLATE_LABELS } from "@/server/clients/schemas";
import { Badge, Card, PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { TemplateForm } from "@/components/clients/client-forms";
import { SmallAction } from "@/components/sales/sales-forms";
import { setTemplateStatusAction } from "../../clients/actions";

export const metadata = { title: "Agreement templates" };

export default async function TemplatesPage() {
  const ctx = await requireStaffPage("templates.manage");
  const rows = await listTemplates(ctx);
  return (
    <>
      <PageHeader title="Agreement templates" description="BBM's own MOU, agreement, SOW and NDA wording. NEXORA only fills placeholders from verified records; it never writes clauses. Active templates are locked; edit by saving a new version." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {rows.map((t) => (
            <Card key={t.id} className="space-y-2">
              <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{TEMPLATE_LABELS[t.kind as keyof typeof TEMPLATE_LABELS]}: {t.name}</span><Badge>v{t.version}</Badge><Badge tone={t.status === "active" ? "good" : "neutral"}>{t.status}</Badge>{t.activated_at && <span className="text-xs text-muted">active since {fmtDateTime(t.activated_at)}</span>}</div>
              {t.notes && <p className="text-xs text-muted">{t.notes}</p>}
              <details><summary className="cursor-pointer text-sm underline">View text</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap rounded bg-blush p-3 text-xs">{t.body}</pre></details>
              <div className="flex gap-2">
                {t.status === "draft" && <SmallAction label="Activate" action={setTemplateStatusAction.bind(null, { id: t.id, status: "active" })} confirm="Activate this template? Its text will be locked." />}
                {t.status === "active" && <SmallAction label="Retire" variant="ghost" action={setTemplateStatusAction.bind(null, { id: t.id, status: "retired" })} />}
              </div>
            </Card>
          ))}
          {rows.length === 0 && <Card><p className="text-sm text-muted">No templates yet. Paste BBM’s approved MOU wording to start.</p></Card>}
        </div>
        <div className="space-y-4">
          <Card><h2 className="mb-2 font-display text-base font-semibold">Add a template</h2><TemplateForm /></Card>
          <Card className="text-xs"><h2 className="mb-2 font-display text-base font-semibold">Placeholders</h2>
            <ul className="space-y-1">{PLACEHOLDERS.map(([k, l]) => <li key={k}><code>{`{{${k}}}`}</code> · {l}</li>)}</ul>
            <p className="mt-2 text-muted">A placeholder without a stored value stays visible and blocks approval until someone fills it.</p>
          </Card>
        </div>
      </div>
    </>
  );
}
