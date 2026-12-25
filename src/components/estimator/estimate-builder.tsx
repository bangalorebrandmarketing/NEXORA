"use client";
import { useMemo, useState } from "react";
import * as A from "@/app/(app)/estimates/actions";
import { estimateTotals, lineAmount, lineHours, priceFromHours, type Billing } from "@/lib/estimate";
import { Alert, Badge, Button, Card, Field, Input, Select } from "@/components/ui";
import { Msg, useAction } from "@/components/sales/sales-forms";
import type { RateAddon, RateService } from "@/server/estimator/estimator";

export interface BuilderLine {
  key: string; block_id: string; block_title: string; kind: "base" | "driver" | "addon" | "custom";
  estimator_service_id: string | null; source_id: string | null; label: string; unit: string | null;
  quantity: number; hours_per_unit: number; price_per_unit: number; billing: Billing; complimentary: boolean; help?: string | null;
}
const inr = (n: number) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(n);
const hrs = (n: number) => `${Number(n.toFixed(2))} h`;
const BILL: Record<Billing, string> = { one_time: "One-time", monthly: "Monthly" };
const uid = () => crypto.randomUUID();
const num = (v: string) => { const n = Number(v); return Number.isFinite(n) && n >= 0 ? n : 0; };

function serviceLines(s: RateService): BuilderLine[] {
  const block = uid();
  const out: BuilderLine[] = [];
  if (s.base_label) out.push({ key: uid(), block_id: block, block_title: s.name, kind: "base", estimator_service_id: s.id, source_id: null, label: s.base_label, unit: null, quantity: 1, hours_per_unit: Number(s.base_hours), price_per_unit: Number(s.base_price), billing: s.base_billing, complimentary: false });
  for (const d of s.drivers) out.push({ key: uid(), block_id: block, block_title: s.name, kind: "driver", estimator_service_id: s.id, source_id: d.id, label: d.label, unit: d.unit, quantity: Number(d.default_qty), hours_per_unit: Number(d.hours_per_unit), price_per_unit: Number(d.price_per_unit), billing: d.billing, complimentary: false, help: d.help });
  return out;
}

export function EstimateBuilder({ estimateId, editable, services, generalAddons, initialLines, initialAdjustment, taxPercent, taxLabel, hourlyRate, ratesConfirmed }: {
  estimateId: string; editable: boolean; services: RateService[]; generalAddons: RateAddon[]; initialLines: BuilderLine[];
  initialAdjustment: number; taxPercent: number | null; taxLabel: string | null; hourlyRate: number; ratesConfirmed: boolean;
}) {
  const [lines, setLines] = useState<BuilderLine[]>(initialLines);
  const [adjustment, setAdjustment] = useState(initialAdjustment);
  const [dirty, setDirty] = useState(false);
  const [pick, setPick] = useState("");
  const { pending, error, done, run } = useAction();
  const taxLine = taxLabel && taxLabel.includes("%") ? taxLabel : `${taxLabel ?? "Tax"} (${taxPercent}%)`;
  const totals = useMemo(() => estimateTotals(lines, adjustment, taxPercent), [lines, adjustment, taxPercent]);
  const blocks = useMemo(() => {
    const m = new Map<string, BuilderLine[]>();
    for (const l of lines) m.set(l.block_id, [...(m.get(l.block_id) ?? []), l]);
    return [...m.entries()];
  }, [lines]);
  const change = (next: BuilderLine[]) => { setLines(next); setDirty(true); };
  const patch = (key: string, p: Partial<BuilderLine>) => change(lines.map((l) => (l.key === key ? { ...l, ...p } : l)));
  const addService = () => { const s = services.find((x) => x.id === pick); if (s) { change([...lines, ...serviceLines(s)]); setPick(""); } };
  const insertAfterBlock = (blockId: string, l: BuilderLine) => {
    const idx = lines.map((x) => x.block_id).lastIndexOf(blockId);
    change([...lines.slice(0, idx + 1), l, ...lines.slice(idx + 1)]);
  };
  const save = () => run(() => A.saveEstimateLinesAction({
    id: estimateId, adjustment,
    lines: lines.map((l) => ({ block_id: l.block_id, block_title: l.block_title, kind: l.kind, estimator_service_id: l.estimator_service_id, source_id: l.source_id, label: l.label, unit: l.unit, quantity: l.quantity, hours_per_unit: l.hours_per_unit, price_per_unit: l.price_per_unit, billing: l.billing, complimentary: l.complimentary })),
  }), () => setDirty(false), "Estimate saved.");

  const byCategory = services.reduce<Record<string, RateService[]>>((a, s) => { (a[s.category] ??= []).push(s); return a; }, {});

  return (
    <div className="grid gap-4 lg:grid-cols-3">
      <div className="space-y-4 lg:col-span-2">
        {!ratesConfirmed && <Alert tone="warn">These are draft starting rates. An admin confirms or edits them in Settings, Estimator.</Alert>}
        {editable && (
          <Card className="flex flex-wrap items-end gap-2">
            <Field label="Add a service">
              <Select value={pick} onChange={(e) => setPick(e.target.value)} data-testid="add-service-select" className="min-w-64">
                <option value="">Choose a service…</option>
                {Object.entries(byCategory).map(([cat, list]) => (
                  <optgroup key={cat} label={cat}>{list.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</optgroup>
                ))}
              </Select>
            </Field>
            <Button type="button" onClick={addService} disabled={!pick} data-testid="add-service">Add service</Button>
          </Card>
        )}
        {blocks.length === 0 && <Card className="text-sm text-muted">No services yet. Add one above to start the estimate.</Card>}
        {blocks.map(([blockId, bl]) => {
          const svc = services.find((s) => s.id === bl[0].estimator_service_id);
          const addons = [...(svc?.addons ?? []), ...generalAddons];
          const bt = estimateTotals(bl, 0, null);
          return (
            <Card key={blockId} className="space-y-3" data-testid="estimate-block">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="font-display text-base font-semibold">{bl[0].block_title}</h3>
                {svc?.description && <span className="text-xs text-muted">{svc.description}</span>}
                <span className="ml-auto text-sm text-muted">
                  {bt.oneTime.subtotal > 0 && <>{inr(bt.oneTime.subtotal)} one-time · {hrs(bt.oneTime.hours)}</>}
                  {bt.oneTime.subtotal > 0 && bt.monthly.subtotal > 0 && " | "}
                  {bt.monthly.subtotal > 0 && <>{inr(bt.monthly.subtotal)}/month · {hrs(bt.monthly.hours)}/month</>}
                </span>
                {editable && <Button type="button" variant="ghost" onClick={() => change(lines.filter((l) => l.block_id !== blockId))}>Remove service</Button>}
              </div>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[700px] text-sm">
                  <thead className="text-left text-xs text-muted">
                    <tr><th className="min-w-[200px] py-1">Item</th><th className="w-20">Qty</th><th className="w-20">Hrs / unit</th><th className="w-24">₹ / unit</th><th className="w-20 text-right">Hours</th><th className="w-28 text-right">Amount</th><th className="w-12" title="Complimentary">Free</th><th className="w-8" /></tr>
                  </thead>
                  <tbody>
                    {bl.map((l) => (
                      <tr key={l.key} className="border-t border-line align-top" data-testid="estimate-line">
                        <td className="py-2 pr-2">
                          {editable && l.kind === "custom"
                            ? <Input value={l.label} onChange={(e) => patch(l.key, { label: e.target.value })} aria-label="Item name" />
                            : <span className="font-medium">{l.label}</span>}
                          <div className="text-xs text-muted">
                            {l.unit ? `per ${l.unit}` : "fixed"} · {BILL[l.billing]}{l.kind === "addon" || l.kind === "custom" ? " · add-on" : ""}
                            {l.help ? ` · ${l.help}` : ""}
                          </div>
                        </td>
                        <td className="pr-2"><Input type="number" min={0} step="any" value={l.quantity} disabled={!editable} onChange={(e) => patch(l.key, { quantity: num(e.target.value) })} aria-label={`Quantity: ${l.label}`} className="w-20 px-2" /></td>
                        <td className="pr-2"><Input type="number" min={0} step="any" value={l.hours_per_unit} disabled={!editable} onChange={(e) => patch(l.key, { hours_per_unit: num(e.target.value) })} aria-label={`Hours per unit: ${l.label}`} className="w-20 px-2" /></td>
                        <td className="pr-2"><Input type="number" min={0} step="any" value={l.price_per_unit} disabled={!editable} onChange={(e) => patch(l.key, { price_per_unit: num(e.target.value) })} aria-label={`Rate: ${l.label}`} className="w-24 px-2" /></td>
                        <td className="whitespace-nowrap pt-3 text-right">{hrs(lineHours(l))}</td>
                        <td className="whitespace-nowrap pt-3 text-right">{l.complimentary ? <Badge tone="good">Complimentary</Badge> : inr(lineAmount(l))}</td>
                        <td className="pt-3 text-center"><input type="checkbox" checked={l.complimentary} disabled={!editable} onChange={(e) => patch(l.key, { complimentary: e.target.checked })} aria-label={`Complimentary: ${l.label}`} /></td>
                        <td className="pt-2">{editable && <button type="button" className="px-1 text-muted hover:text-brand-pink" onClick={() => change(lines.filter((x) => x.key !== l.key))} aria-label={`Remove ${l.label}`}>×</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {editable && <AddonBar addons={addons} hourlyRate={hourlyRate} onAdd={(l) => insertAfterBlock(blockId, { ...l, block_id: blockId, block_title: bl[0].block_title, estimator_service_id: bl[0].estimator_service_id })} />}
            </Card>
          );
        })}
      </div>

      <div className="space-y-4">
        <Card className="space-y-3 lg:sticky lg:top-4" data-testid="estimate-totals">
          <h2 className="font-display text-lg font-semibold">Estimate</h2>
          <div className="space-y-1 text-sm">
            <div className="text-xs font-semibold uppercase tracking-wide text-muted">One-time</div>
            <Row k="Work hours" v={hrs(totals.oneTime.hours)} />
            <Row k="Fees" v={inr(totals.oneTime.subtotal)} />
            {editable ? (
              <label className="flex items-center justify-between gap-2"><span>Negotiated reduction</span>
                <Input type="number" min={0} step="any" value={adjustment} onChange={(e) => { setAdjustment(num(e.target.value)); setDirty(true); }} className="w-32 text-right" aria-label="Negotiated reduction" />
              </label>
            ) : totals.oneTime.adjustment > 0 && <Row k="Negotiated reduction" v={`- ${inr(totals.oneTime.adjustment)}`} />}
            {taxPercent !== null && <Row k={taxLine} v={inr(totals.oneTime.tax)} />}
            <Row k="One-time total" v={inr(totals.oneTime.total)} strong testId="one-time-total" />
          </div>
          {(totals.monthly.subtotal > 0 || totals.monthly.hours > 0) && (
            <div className="space-y-1 border-t border-line pt-3 text-sm">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted">Every month</div>
              <Row k="Work hours" v={`${hrs(totals.monthly.hours)}/month`} />
              <Row k="Fees" v={inr(totals.monthly.subtotal)} />
              {taxPercent !== null && <Row k={taxLine} v={inr(totals.monthly.tax)} />}
              <Row k="Monthly total" v={inr(totals.monthly.total)} strong testId="monthly-total" />
            </div>
          )}
          {taxPercent === null && <p className="text-xs text-muted">Tax not applied to this estimate.</p>}
          {editable && (
            <div className="space-y-2 border-t border-line pt-3">
              <Button type="button" onClick={save} disabled={pending || !dirty} className="w-full" data-testid="save-estimate">{pending ? "Saving…" : dirty ? "Save estimate" : "Saved"}</Button>
              {dirty && <p className="text-xs text-brand-orange">Unsaved changes</p>}
              <Msg error={error} done={done} />
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}

function Row({ k, v, strong, testId }: { k: string; v: string; strong?: boolean; testId?: string }) {
  return <div className={`flex justify-between gap-2 ${strong ? "font-semibold" : ""}`}><span>{k}</span><span data-testid={testId}>{v}</span></div>;
}

function AddonBar({ addons, hourlyRate, onAdd }: { addons: RateAddon[]; hourlyRate: number; onAdd: (l: Omit<BuilderLine, "block_id" | "block_title" | "estimator_service_id">) => void }) {
  const [sel, setSel] = useState("");
  const [custom, setCustom] = useState(false);
  const [c, setC] = useState({ label: "", quantity: 1, hours: 1, price: priceFromHours(1, hourlyRate), billing: "one_time" as Billing, priceTouched: false });
  return (
    <div className="flex flex-wrap items-end gap-2 rounded-md bg-blush/50 p-2">
      <Field label="Add-on">
        <Select value={sel} onChange={(e) => setSel(e.target.value)} className="min-w-56" aria-label="Add-on">
          <option value="">Choose an add-on…</option>
          {addons.map((a) => <option key={a.id} value={a.id}>{a.name} ({Number(a.hours_per_unit)} h, ₹{Number(a.price_per_unit)}/{a.unit}{a.billing === "monthly" ? ", monthly" : ""})</option>)}
        </Select>
      </Field>
      <Button type="button" variant="secondary" disabled={!sel} onClick={() => {
        const a = addons.find((x) => x.id === sel); if (!a) return;
        onAdd({ key: uid(), kind: "addon", source_id: a.id, label: a.name, unit: a.unit, quantity: 1, hours_per_unit: Number(a.hours_per_unit), price_per_unit: Number(a.price_per_unit), billing: a.billing, complimentary: false, help: a.description });
        setSel("");
      }}>+ Add-on</Button>
      <Button type="button" variant="ghost" onClick={() => setCustom((v) => !v)}>+ Custom add-on</Button>
      {custom && (
        <div className="flex w-full flex-wrap items-end gap-2" data-testid="custom-addon">
          <Field label="What is it"><Input value={c.label} onChange={(e) => setC({ ...c, label: e.target.value })} className="min-w-56" /></Field>
          <Field label="Qty"><Input type="number" min={0} step="any" value={c.quantity} onChange={(e) => setC({ ...c, quantity: num(e.target.value) })} className="w-20" /></Field>
          <Field label="Hours / unit"><Input type="number" min={0} step="any" value={c.hours} onChange={(e) => { const h = num(e.target.value); setC({ ...c, hours: h, price: c.priceTouched ? c.price : priceFromHours(h, hourlyRate) }); }} className="w-24" /></Field>
          <Field label="Rate / unit (₹)" hint={`Standard ₹${hourlyRate}/h`}><Input type="number" min={0} step="any" value={c.price} onChange={(e) => setC({ ...c, price: num(e.target.value), priceTouched: true })} className="w-28" /></Field>
          <Field label="Billing"><Select value={c.billing} onChange={(e) => setC({ ...c, billing: e.target.value as Billing })}><option value="one_time">One-time</option><option value="monthly">Monthly</option></Select></Field>
          <Button type="button" disabled={!c.label.trim()} onClick={() => {
            onAdd({ key: uid(), kind: "custom", source_id: null, label: c.label.trim(), unit: "item", quantity: c.quantity, hours_per_unit: c.hours, price_per_unit: c.price, billing: c.billing, complimentary: false });
            setC({ label: "", quantity: 1, hours: 1, price: priceFromHours(1, hourlyRate), billing: "one_time", priceTouched: false }); setCustom(false);
          }}>Add</Button>
        </div>
      )}
    </div>
  );
}
