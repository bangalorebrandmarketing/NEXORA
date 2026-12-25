import { requireStaffPage } from "@/server/auth/session";
import { getSettings, rateCard } from "@/server/estimator/estimator";
import { unwrap } from "@/server/context";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDateTime, fmtMoney } from "@/lib/format";
import { AddonForm, DriverForm, EstimatorSettingsForm, RateServiceForm } from "@/components/estimator/rate-forms";

export const metadata = { title: "Estimator rates" };

export default async function EstimatorSettingsPage() {
  const ctx = await requireStaffPage("services.read");
  const write = ctx.user.permissions.has("services.write");
  const [settings, card, taxRules] = await Promise.all([
    getSettings(ctx), rateCard(ctx, { includeInactive: true }),
    ctx.supabase.from("tax_rules").select("id,name,rate").eq("active", true).order("name").then(unwrap) as Promise<{ id: string; name: string; rate: string }[]>,
  ]);
  return (
    <>
      <PageHeader title="Estimator rates" description="The rate card behind Estimates: each service, its sizing questions (pages, posts, days…), standard hours and charges, and the add-ons offered. Changes apply to new lines; saved estimates keep their numbers." />
      {settings.rates_confirmed
        ? <Alert tone="success">Rates confirmed{settings.confirmed_at ? ` on ${fmtDateTime(settings.confirmed_at)}` : ""}.</Alert>
        : <Alert tone="warn">Draft rate card. The starting values use BBM’s MOU prices where they exist (logo, website, creatives, AI reels, WhatsApp automation, Google Business, pamphlet) and proposed hours and prices for the rest. Review them, then tick “confirmed”.</Alert>}
      <div className="mt-4 grid gap-4 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {card.services.map((s) => (
            <Card key={s.id} className="space-y-2" data-testid="rate-service">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{s.name}</span><Badge>{s.category}</Badge>{!s.active && <Badge tone="warn">inactive</Badge>}
                {s.base_label && <span className="text-sm text-muted">Base: {s.base_label} · {Number(s.base_hours)} h · {fmtMoney(s.base_price)}{s.base_billing === "monthly" ? "/month" : ""}</span>}
              </div>
              <ul className="text-sm">
                {s.drivers.map((d) => <li key={d.id}>• {d.label}: {Number(d.hours_per_unit)} h and {fmtMoney(d.price_per_unit)} per {d.unit}{d.billing === "monthly" ? " (monthly)" : ""}, default {Number(d.default_qty)}{!d.active ? " (inactive)" : ""}</li>)}
              </ul>
              {s.addons.length > 0 && <p className="text-xs text-muted">Add-ons: {s.addons.map((a) => `${a.name} (${Number(a.hours_per_unit)} h, ${fmtMoney(a.price_per_unit)}/${a.unit}${a.billing === "monthly" ? ", monthly" : ""})`).join("; ")}</p>}
              {write && (
                <details><summary className="cursor-pointer text-sm underline">Edit</summary>
                  <div className="mt-3 space-y-4">
                    <RateServiceForm s={s} />
                    <div className="space-y-2"><h4 className="text-sm font-semibold">Sizing questions</h4>{s.drivers.map((d) => <DriverForm key={d.id} serviceId={s.id} d={d} />)}<DriverForm serviceId={s.id} /></div>
                    <div className="space-y-2"><h4 className="text-sm font-semibold">Add-ons</h4>{s.addons.map((a) => <AddonForm key={a.id} serviceId={s.id} a={a} />)}<AddonForm serviceId={s.id} /></div>
                  </div>
                </details>
              )}
            </Card>
          ))}
        </div>
        <div className="space-y-4">
          <Card className="space-y-2"><h2 className="font-display text-base font-semibold">Settings</h2>
            {write ? <EstimatorSettingsForm s={settings} taxRules={taxRules} /> : <p className="text-sm">Hourly rate {fmtMoney(settings.hourly_rate)} · {settings.tax ? `${settings.tax.name}` : "no tax"}</p>}
          </Card>
          <Card className="space-y-2"><h2 className="font-display text-base font-semibold">Add-ons for every service</h2>
            <ul className="text-sm">{card.generalAddons.map((a) => <li key={a.id}>• {a.name}: {Number(a.hours_per_unit)} h, {fmtMoney(a.price_per_unit)}/{a.unit}</li>)}</ul>
            {write && <details><summary className="cursor-pointer text-sm underline">Edit</summary><div className="mt-2 space-y-2">{card.generalAddons.map((a) => <AddonForm key={a.id} serviceId={null} a={a} />)}<AddonForm serviceId={null} /></div></details>}
          </Card>
          {write && <Card className="space-y-2"><h2 className="font-display text-base font-semibold">Add a service</h2><RateServiceForm /></Card>}
        </div>
      </div>
    </>
  );
}
