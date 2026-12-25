import { requireStaffPage } from "@/server/auth/session";
import { listTemplates } from "@/server/comms/comms";
import { PURPOSE_LABELS } from "@/server/comms/schemas";
import { Badge, Card, PageHeader } from "@/components/ui";
import { SmallAction } from "@/components/sales/sales-forms";
import { TemplateForm } from "@/components/comms/comms-forms";
import * as A from "../../communications/actions";

export const metadata = { title: "Email templates" };

export default async function EmailTemplatesPage() {
  const ctx = await requireStaffPage("comms.approve");
  const templates = await listTemplates(ctx);
  return (
    <>
      <PageHeader title="Email templates" description="BBM's own wording for proposals, agreements, onboarding, progress, reminders, change requests, handovers, renewals and invoices. NEXORA ships none: nothing is invented." />
      <div className="max-w-3xl space-y-4">
        {templates.map((t) => (
          <Card key={t.id} className="space-y-2" data-testid="email-template">
            <div className="flex flex-wrap items-center gap-2"><Badge>{PURPOSE_LABELS[t.purpose]}</Badge><b>{t.name}</b>{!t.active && <Badge tone="neutral">inactive</Badge>}
              <SmallAction label={t.active ? "Deactivate" : "Activate"} variant="ghost" action={A.setTemplateActiveAction.bind(null, { id: t.id, active: !t.active })} /></div>
            <details><summary className="cursor-pointer text-sm">Edit</summary><div className="pt-2"><TemplateForm initial={t} /></div></details>
          </Card>
        ))}
        <Card className="space-y-2"><h2 className="font-display text-lg font-semibold">Add a template</h2><TemplateForm /></Card>
      </div>
    </>
  );
}
