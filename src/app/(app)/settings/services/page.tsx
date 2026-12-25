import { requireStaffPage } from "@/server/auth/session";
import { listServices } from "@/server/sales/sales";
import { unwrap } from "@/server/context";
import { PRICING_LABELS } from "@/server/sales/schemas";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { fmtMoney } from "@/lib/format";
import { RoleRateForm, ServiceCostingForm, ServiceForm } from "@/components/sales/sales-forms";

export const metadata = { title: "Services" };

export default async function ServicesPage() {
  const ctx = await requireStaffPage("services.read");
  const services = await listServices(ctx);
  const perms = ctx.user.permissions;
  const write = perms.has("services.write");
  const internal = perms.has("pricing.internal");
  const [rates, costing] = internal
    ? await Promise.all([
        ctx.supabase.from("role_cost_rates").select("role_label,hourly_cost").order("role_label").then(unwrap) as Promise<{ role_label: string; hourly_cost: string }[]>,
        ctx.supabase.from("service_costing").select("service_id,floor_unit_price,direct_cost_per_unit").then(unwrap) as Promise<{ service_id: string; floor_unit_price: string | null; direct_cost_per_unit: string }[]>,
      ])
    : [[], []];

  return (
    <>
      <PageHeader title="Services catalogue" description="Services BBM sells. Quotation lines can start from these. Prices here are list prices; every quote is still approved by a person." />
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {services.length === 0 && <Empty title="No services yet">Add BBM’s services so quotations can use them.</Empty>}
          {services.map((s) => {
            const c = costing.find((x) => x.service_id === s.id);
            return (
              <Card key={s.id} className="space-y-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{s.name}</span><Badge>{s.category}</Badge><Badge tone={s.status === "active" ? "good" : "neutral"}>{s.status}</Badge>
                  <span className="text-sm text-muted">{PRICING_LABELS[s.pricing_model as keyof typeof PRICING_LABELS]} · {s.list_price ? fmtMoney(s.list_price, s.currency) : "Quoted case by case"}{s.unit_label ? ` / ${s.unit_label}` : ""}</span>
                </div>
                {s.description && <p className="text-sm">{s.description}</p>}
                {s.task_template.length > 0 && <p className="text-xs text-muted">Tasks: {s.task_template.map((t) => `${t.task} (${t.role}, ${t.hours} h)`).join("; ")}</p>}
                {internal && <ServiceCostingForm serviceId={s.id} floor={c?.floor_unit_price ?? ""} direct={c?.direct_cost_per_unit ?? "0"} />}
                {write && (
                  <details><summary className="cursor-pointer text-sm underline">Edit</summary><div className="mt-3">
                    <ServiceForm initial={{ id: s.id, code: s.code, name: s.name, category: s.category, description: s.description ?? "", pricing_model: s.pricing_model, unit_label: s.unit_label ?? "", list_price: s.list_price ?? "", deliverables: s.deliverables.join("\n"), task_template: s.task_template.map((t) => `${t.task} | ${t.role} | ${t.hours}`).join("\n"), skills: s.skills.join(", "), tools: s.tools.join(", "), standard_duration_days: s.standard_duration_days ? String(s.standard_duration_days) : "", status: s.status }} />
                  </div></details>
                )}
              </Card>
            );
          })}
        </div>
        <div className="space-y-4">
          {write && <Card className="space-y-2"><h2 className="font-display text-base font-semibold">Add a service</h2><ServiceForm /></Card>}
          {internal && (
            <Card className="space-y-2">
              <h2 className="font-display text-base font-semibold">Internal hourly cost by role</h2>
              <p className="text-xs text-muted">Used to estimate internal cost from task templates. Never shown to clients.</p>
              <ul className="text-sm">{rates.map((r) => <li key={r.role_label}>{r.role_label}: {fmtMoney(r.hourly_cost)}/h</li>)}</ul>
              <RoleRateForm />
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
