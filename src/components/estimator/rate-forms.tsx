"use client";
import * as A from "@/app/(app)/estimates/actions";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { formObj, f, Msg, useAction } from "@/components/sales/sales-forms";
import type { RateAddon, RateDriver, RateService } from "@/server/estimator/estimator";

const BillingSelect = ({ value }: { value?: string }) => (
  <Select name="billing" defaultValue={value ?? "one_time"}><option value="one_time">One-time</option><option value="monthly">Monthly</option></Select>
);
const Active = ({ on }: { on?: boolean }) => (
  <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="active" defaultChecked={on ?? true} /> Active</label>
);

export function EstimatorSettingsForm({ s, taxRules }: { s: { hourly_rate: string; tax_rule_id: string | null; validity_days: number; rates_confirmed: boolean }; taxRules: { id: string; name: string; rate: string }[] }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.saveEstimatorSettingsAction(o), undefined, "Saved."); }}>
      <Field label="Standard hourly rate (₹)" hint="Used to price custom add-ons from hours" error={f(error, "hourly_rate")}><Input name="hourly_rate" inputMode="decimal" defaultValue={s.hourly_rate} required /></Field>
      <Field label="Tax on estimates">
        <Select name="tax_rule_id" defaultValue={s.tax_rule_id ?? ""}><option value="">No tax</option>{taxRules.map((t) => <option key={t.id} value={t.id}>{t.name} ({Number(t.rate)}%)</option>)}</Select>
      </Field>
      <Field label="Estimates valid for (days)" error={f(error, "validity_days")}><Input name="validity_days" inputMode="numeric" defaultValue={String(s.validity_days)} required /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="rates_confirmed" defaultChecked={s.rates_confirmed} /> Rates reviewed and confirmed by BBM</label>
      <Button disabled={pending}>Save</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function RateServiceForm({ s }: { s?: RateService }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="grid gap-2 sm:grid-cols-2" onSubmit={(e) => { const o = formObj(e); run(() => A.saveRateServiceAction({ ...o, id: s?.id ?? "" }), undefined, "Saved."); }}>
      <Field label="Name" error={f(error, "name")}><Input name="name" defaultValue={s?.name} required /></Field>
      <Field label="Code" error={f(error, "code")}><Input name="code" defaultValue={s?.code} required /></Field>
      <Field label="Category"><Input name="category" defaultValue={s?.category} required /></Field>
      <Field label="Order"><Input name="position" inputMode="numeric" defaultValue={String(s?.position ?? 0)} /></Field>
      <div className="sm:col-span-2"><Field label="Description"><Textarea name="description" rows={2} defaultValue={s?.description ?? ""} /></Field></div>
      <div className="sm:col-span-2"><Field label="Base fee label" hint="Leave empty if the service has no fixed base fee"><Input name="base_label" defaultValue={s?.base_label ?? ""} /></Field></div>
      <Field label="Base hours"><Input name="base_hours" inputMode="decimal" defaultValue={s?.base_hours ?? "0"} /></Field>
      <Field label="Base price (₹)"><Input name="base_price" inputMode="decimal" defaultValue={s?.base_price ?? "0"} /></Field>
      <Field label="Base billing"><Select name="base_billing" defaultValue={s?.base_billing ?? "one_time"}><option value="one_time">One-time</option><option value="monthly">Monthly</option></Select></Field>
      <div className="flex items-end"><Active on={s?.active} /></div>
      <div className="sm:col-span-2 flex items-center gap-2"><Button variant="secondary" disabled={pending}>{s ? "Save service" : "Add service"}</Button><Msg error={error} done={done} /></div>
    </form>
  );
}

export function DriverForm({ serviceId, d }: { serviceId: string; d?: RateDriver }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.saveDriverAction({ ...o, id: d?.id ?? "", estimator_service_id: serviceId }), () => { if (!d) form.reset(); }, "Saved."); }}>
      <Field label="Sizing question" error={f(error, "label")}><Input name="label" defaultValue={d?.label} required className="w-56" /></Field>
      <Field label="Unit"><Input name="unit" defaultValue={d?.unit} required className="w-28" placeholder="page" /></Field>
      <Field label="Hours / unit"><Input name="hours_per_unit" inputMode="decimal" defaultValue={d?.hours_per_unit ?? "0"} className="w-20" /></Field>
      <Field label="₹ / unit"><Input name="price_per_unit" inputMode="decimal" defaultValue={d?.price_per_unit ?? "0"} className="w-24" /></Field>
      <Field label="Default qty"><Input name="default_qty" inputMode="decimal" defaultValue={d?.default_qty ?? "0"} className="w-20" /></Field>
      <Field label="Billing"><BillingSelect value={d?.billing} /></Field>
      <Field label="Help"><Input name="help" defaultValue={d?.help ?? ""} className="w-56" /></Field>
      <input type="hidden" name="position" value={String(d?.position ?? 0)} />
      <Active on={d?.active} />
      <Button variant="secondary" disabled={pending}>{d ? "Save" : "Add question"}</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function AddonForm({ serviceId, a }: { serviceId: string | null; a?: RateAddon }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.saveAddonAction({ ...o, id: a?.id ?? "", estimator_service_id: serviceId ?? "" }), () => { if (!a) form.reset(); }, "Saved."); }}>
      <Field label="Add-on" error={f(error, "name")}><Input name="name" defaultValue={a?.name} required className="w-56" /></Field>
      <Field label="Unit"><Input name="unit" defaultValue={a?.unit ?? "item"} required className="w-24" /></Field>
      <Field label="Hours / unit"><Input name="hours_per_unit" inputMode="decimal" defaultValue={a?.hours_per_unit ?? "0"} className="w-20" /></Field>
      <Field label="₹ / unit"><Input name="price_per_unit" inputMode="decimal" defaultValue={a?.price_per_unit ?? "0"} className="w-24" /></Field>
      <Field label="Billing"><BillingSelect value={a?.billing} /></Field>
      <Field label="Description"><Input name="description" defaultValue={a?.description ?? ""} className="w-56" /></Field>
      <input type="hidden" name="position" value={String(a?.position ?? 0)} />
      <Active on={a?.active} />
      <Button variant="secondary" disabled={pending}>{a ? "Save" : "Add add-on"}</Button>
      <Msg error={error} done={done} />
    </form>
  );
}
