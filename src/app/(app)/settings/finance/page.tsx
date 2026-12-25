import { requireStaffPage } from "@/server/auth/session";
import { listTaxRules } from "@/server/finance/finance";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { SmallAction } from "@/components/sales/sales-forms";
import { TaxRuleForm } from "@/components/finance/finance-forms";
import * as A from "../../finance/actions";

export const metadata = { title: "Tax rules" };

export default async function FinanceSettingsPage() {
  const ctx = await requireStaffPage("settings.manage");
  const rules = await listTaxRules(ctx);
  return (
    <>
      <PageHeader title="Tax rules" description="Taxes that can be applied to invoices. NEXORA assumes no GST status or rate: add only what BBM's accountant confirms for BBM's registration." />
      <div className="max-w-3xl space-y-4">
        <Alert tone="info">Invoice numbering, bank details and default payment terms are in Organisation details.</Alert>
        <Card className="space-y-2">
          {rules.length === 0 ? <p className="text-sm text-muted">No tax rules yet. Invoices without a tax rule show no tax.</p> : (
            <ul className="space-y-2 text-sm">{rules.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2"><b>{r.name}</b> {Number(r.rate)}% {r.notes && <span className="text-muted">· {r.notes}</span>}<Badge tone={r.active ? "good" : "neutral"}>{r.active ? "active" : "inactive"}</Badge>
                <SmallAction label={r.active ? "Deactivate" : "Activate"} variant="ghost" action={A.setTaxRuleActiveAction.bind(null, { id: r.id, active: !r.active })} /></li>
            ))}</ul>
          )}
        </Card>
        <Card className="space-y-2"><h2 className="font-display text-lg font-semibold">Add a tax rule</h2><TaxRuleForm /></Card>
      </div>
    </>
  );
}
