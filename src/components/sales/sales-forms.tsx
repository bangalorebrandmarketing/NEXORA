"use client";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import * as A from "@/app/(app)/sales/actions";
import { BRD_SECTIONS, PRICING_LABELS, PRICING_MODELS, STAGES, type BrdContent } from "@/server/sales/schemas";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionResult } from "@/lib/result";

export type Err = { message: string; fields: Record<string, string[]> } | null;
export function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<Err>(null);
  const [done, setDone] = useState<string | null>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, onOk?: (d: T) => void, okMsg?: string) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) { setError({ message: r.error.message, fields: r.error.fieldErrors ?? {} }); setDone(null); return; }
      setError(null);
      setDone(okMsg ?? null);
      onOk?.(r.data);
      router.refresh();
    });
  return { pending, error, done, run, router };
}
export const formObj = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  const fd = new FormData(e.currentTarget);
  const o: Record<string, unknown> = {};
  fd.forEach((v, k) => { o[k] = v; });
  e.currentTarget.querySelectorAll<HTMLInputElement>("input[type=checkbox]").forEach((c) => { o[c.name] = c.checked; });
  return o;
};
export const Msg = ({ error, done }: { error: Err; done?: string | null }) => (
  <>{error && <Alert tone="error">{error.message}</Alert>}{done && <Alert tone="success">{done}</Alert>}</>
);
export const f = (error: Err, k: string) => error?.fields[k];

export function NewOpportunityForm({ leadId, defaultTitle }: { leadId: string; defaultTitle: string }) {
  const { pending, error, run, router } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.createOpportunityAction({ ...o, lead_id: leadId }), (d) => router.push(`/sales/${d.id}`)); }}>
      <Field label="Opportunity title" error={f(error, "title")}><Input name="title" defaultValue={defaultTitle} required /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Estimated value (INR, optional)" error={f(error, "estimated_value")}><Input name="estimated_value" inputMode="decimal" /></Field>
        <Field label="Expected close date" error={f(error, "expected_close_date")}><Input name="expected_close_date" type="date" /></Field>
      </div>
      <Msg error={error} />
      <Button disabled={pending}>Open opportunity</Button>
    </form>
  );
}

export function StageControl({ id, stage }: { id: string; stage: string }) {
  const [next, setNext] = useState(stage);
  const { pending, error, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.updateOpportunityAction({ ...o, id })); }}>
      <Field label="Stage"><Select name="stage" value={next} onChange={(e) => setNext(e.target.value)}>{STAGES.map((s) => <option key={s} value={s}>{s}</option>)}</Select></Field>
      {next === "lost" && <Field label="Reason lost" error={f(error, "lost_reason")}><Input name="lost_reason" required /></Field>}
      <Button variant="secondary" disabled={pending || next === stage}>Update stage</Button>
      <Msg error={error} />
    </form>
  );
}

export function DiscoveryForm({ opportunityId, initial }: { opportunityId: string; initial?: { id: string; title: string; meeting_at: string; attendees: string; meet_url: string; notes: string; questions: string; actions: string; next_steps: string; recording_consent: boolean } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.saveDiscoveryAction({ ...o, opportunity_id: opportunityId, id: initial?.id }), undefined, "Discovery saved."); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Meeting title" error={f(error, "title")}><Input name="title" defaultValue={initial?.title ?? "Discovery call"} required /></Field>
        <Field label="Meeting time (IST)"><Input name="meeting_at" type="datetime-local" defaultValue={initial?.meeting_at} /></Field>
      </div>
      <Field label="Meet link (https)" error={f(error, "meet_url")} hint="Paste the Google Meet link. Calendar sync is not connected yet."><Input name="meet_url" defaultValue={initial?.meet_url} /></Field>
      <Field label="Attendees" hint="One per line"><Textarea name="attendees" rows={2} defaultValue={initial?.attendees} /></Field>
      <Field label="Questions asked"><Textarea name="questions" rows={3} defaultValue={initial?.questions} /></Field>
      <Field label="Notes"><Textarea name="notes" rows={5} defaultValue={initial?.notes} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Action items"><Textarea name="actions" rows={3} defaultValue={initial?.actions} /></Field>
        <Field label="Next steps"><Textarea name="next_steps" rows={3} defaultValue={initial?.next_steps} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="recording_consent" defaultChecked={initial?.recording_consent} /> Everyone consented to recording</label>
      <Msg error={error} done={done} />
      <Button disabled={pending}>{initial ? "Save discovery" : "Add discovery"}</Button>
    </form>
  );
}

const RESEARCH_FIELDS = [
  ["industry", "Industry"], ["business_model", "Business model"], ["audience", "Audience"], ["geography", "Geography"],
  ["competitors", "Competitors"], ["web_presence", "Website and social presence"], ["challenges", "Challenges"],
] as const;
export function ResearchForm({ opportunityId, initial }: { opportunityId: string; initial?: Record<string, string | null> & { id: string } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.saveResearchAction({ ...o, opportunity_id: opportunityId, id: initial?.id }), undefined, "Research saved."); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {RESEARCH_FIELDS.map(([k, label]) => <Field key={k} label={label}><Textarea name={k} rows={2} defaultValue={initial?.[k] ?? ""} /></Field>)}
      </div>
      <Msg error={error} done={done} />
      <Button variant="secondary" disabled={pending}>Save research</Button>
    </form>
  );
}

export function FactForm({ researchId, opportunityId }: { researchId: string; opportunityId: string }) {
  const { pending, error, run } = useAction();
  const [kind, setKind] = useState("hypothesis");
  return (
    <form className="space-y-2 rounded-md border border-line p-3" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addFactAction({ ...o, research_id: researchId, opportunity_id: opportunityId }), () => form.reset()); }}>
      <Field label="Finding" error={f(error, "statement")}><Input name="statement" required /></Field>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Type"><Select name="kind" value={kind} onChange={(e) => setKind(e.target.value)}><option value="hypothesis">Hypothesis</option><option value="verified">Verified fact</option></Select></Field>
        <Field label="Source link" error={f(error, "source_url")}><Input name="source_url" placeholder="https://" /></Field>
        <Field label="Source note"><Input name="source_note" placeholder={kind === "verified" ? "Required if no link" : "Optional"} /></Field>
      </div>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add finding</Button>
    </form>
  );
}

export function SmallAction({ label, variant = "secondary", action, confirm: confirmText, okMsg, onDone }: {
  label: string; variant?: "primary" | "secondary" | "ghost" | "danger"; action: () => Promise<ActionResult<unknown>>; confirm?: string; okMsg?: string; onDone?: (d: unknown) => void;
}) {
  const { pending, error, done, run } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" variant={variant} disabled={pending} onClick={() => { if (confirmText && !window.confirm(confirmText)) return; run(action, onDone, okMsg); }}>{label}</Button>
      <Msg error={error} done={done} />
    </span>
  );
}

export function NewBrdButton({ opportunityId, hasPrevious }: { opportunityId: string; hasPrevious: boolean }) {
  const { pending, error, run, router } = useAction();
  const [summary, setSummary] = useState("");
  return (
    <div className="flex flex-wrap items-end gap-2">
      {hasPrevious && <Field label="What changes in this version?"><Input value={summary} onChange={(e) => setSummary(e.target.value)} /></Field>}
      <Button type="button" disabled={pending} onClick={() => run(() => A.newBrdAction({ opportunity_id: opportunityId, change_summary: summary }), (d) => router.push(`/sales/brd/${d.id}`))}>
        {hasPrevious ? "Start new BRD version" : "Start BRD"}
      </Button>
      <Msg error={error} />
    </div>
  );
}

export function BrdEditor({ id, content, editable }: { id: string; content: BrdContent; editable: boolean }) {
  const [c, setC] = useState<BrdContent>({ ...content, deliverables: content.deliverables?.length ? content.deliverables : [] });
  const { pending, error, done, run } = useAction();
  const setDel = (i: number, k: "item" | "quantity" | "acceptance", v: string) =>
    setC({ ...c, deliverables: c.deliverables.map((d, j) => (j === i ? { ...d, [k]: v } : d)) });
  return (
    <div className="space-y-4">
      {BRD_SECTIONS.map(([k, label]) => (
        <div key={k}>
          <Field label={label}>
            <Textarea rows={k === "scope" || k === "objectives" ? 5 : 3} value={c[k] ?? ""} readOnly={!editable} onChange={(e) => setC({ ...c, [k]: e.target.value })} />
          </Field>
          {k === "scope" && (
            <div className="mt-3 space-y-2">
              <p className="text-sm font-medium">Deliverables</p>
              {c.deliverables.map((d, i) => (
                <div key={i} className="grid gap-2 sm:grid-cols-[2fr_1fr_2fr_auto]">
                  <Input aria-label="Deliverable" placeholder="Deliverable" value={d.item} readOnly={!editable} onChange={(e) => setDel(i, "item", e.target.value)} />
                  <Input aria-label="Quantity" placeholder="Quantity" value={d.quantity ?? ""} readOnly={!editable} onChange={(e) => setDel(i, "quantity", e.target.value)} />
                  <Input aria-label="Acceptance criteria" placeholder="Acceptance criteria" value={d.acceptance ?? ""} readOnly={!editable} onChange={(e) => setDel(i, "acceptance", e.target.value)} />
                  {editable && <Button type="button" variant="ghost" onClick={() => setC({ ...c, deliverables: c.deliverables.filter((_, j) => j !== i) })}>Remove</Button>}
                </div>
              ))}
              {editable && <Button type="button" variant="secondary" onClick={() => setC({ ...c, deliverables: [...c.deliverables, { item: "", quantity: "", acceptance: "" }] })}>Add deliverable</Button>}
            </div>
          )}
        </div>
      ))}
      {editable && (
        <>
          <Msg error={error} done={done} />
          <Button type="button" disabled={pending} onClick={() => run(() => A.saveBrdAction({ id, content: { ...c, deliverables: c.deliverables.filter((d) => d.item.trim()) } }), undefined, "BRD saved.")}>Save BRD</Button>
        </>
      )}
    </div>
  );
}

export function DecisionForm({ kind, id, allowOverride }: { kind: "brd" | "quote"; id: string; allowOverride?: boolean }) {
  const { pending, error, done, run } = useAction();
  const [reason, setReason] = useState("");
  const act = (input: { id: string; approve: boolean; reason: string }): Promise<ActionResult<unknown>> =>
    kind === "brd" ? A.decideBrdAction(input) : A.decideQuotationAction(input);
  return (
    <div className="space-y-2">
      <Field label={allowOverride ? "Reason (required to reject, or to approve below floor/break-even)" : "Reason (required to reject)"} error={f(error, "reason")}>
        <Textarea rows={2} value={reason} onChange={(e) => setReason(e.target.value)} />
      </Field>
      <div className="flex gap-2">
        <Button type="button" disabled={pending} onClick={() => run(() => act({ id, approve: true, reason }), undefined, "Approved.")}>Approve</Button>
        <Button type="button" variant="danger" disabled={pending} onClick={() => run(() => act({ id, approve: false, reason }), undefined, "Rejected.")}>Reject</Button>
      </div>
      <Msg error={error} done={done} />
    </div>
  );
}

// Services -------------------------------------------------------------------------
export interface ServiceFormValues { id?: string; code: string; name: string; category: string; description: string; pricing_model: string; unit_label: string; list_price: string; deliverables: string; task_template: string; skills: string; tools: string; standard_duration_days: string; status: string }
export function ServiceForm({ initial, onDone }: { initial?: ServiceFormValues; onDone?: () => void }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.saveServiceAction({ ...o, id: initial?.id }), () => onDone?.(), "Service saved."); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Code" error={f(error, "code")}><Input name="code" defaultValue={initial?.code} required /></Field>
        <Field label="Name" error={f(error, "name")}><Input name="name" defaultValue={initial?.name} required /></Field>
        <Field label="Category" error={f(error, "category")}><Input name="category" defaultValue={initial?.category} required /></Field>
      </div>
      <Field label="Description"><Textarea name="description" rows={2} defaultValue={initial?.description} /></Field>
      <div className="grid gap-3 sm:grid-cols-4">
        <Field label="Pricing model"><Select name="pricing_model" defaultValue={initial?.pricing_model ?? "monthly"}>{PRICING_MODELS.map((m) => <option key={m} value={m}>{PRICING_LABELS[m]}</option>)}</Select></Field>
        <Field label="Unit"><Input name="unit_label" placeholder="month, post, hour" defaultValue={initial?.unit_label} /></Field>
        <Field label="List price (INR)" error={f(error, "list_price")} hint="Leave blank if quoted case by case"><Input name="list_price" inputMode="decimal" defaultValue={initial?.list_price} /></Field>
        <Field label="Standard duration (days)" error={f(error, "standard_duration_days")}><Input name="standard_duration_days" inputMode="numeric" defaultValue={initial?.standard_duration_days} /></Field>
      </div>
      <Field label="Deliverables" hint="One per line"><Textarea name="deliverables" rows={3} defaultValue={initial?.deliverables} /></Field>
      <Field label="Task template" error={f(error, "task_template")} hint="One per line: Task | role | hours. Used for internal cost estimates and later for task generation."><Textarea name="task_template" rows={4} defaultValue={initial?.task_template} placeholder="Content calendar | strategist | 4" /></Field>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Skills (comma separated)"><Input name="skills" defaultValue={initial?.skills} /></Field>
        <Field label="Tools (comma separated)"><Input name="tools" defaultValue={initial?.tools} /></Field>
        <Field label="Status"><Select name="status" defaultValue={initial?.status ?? "active"}><option value="active">Active</option><option value="draft">Draft</option><option value="retired">Retired</option></Select></Field>
      </div>
      <Msg error={error} done={done} />
      <Button disabled={pending}>{initial?.id ? "Save service" : "Add service"}</Button>
    </form>
  );
}

export function RoleRateForm() {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.setRoleRateAction(o), () => form.reset(), "Rate saved."); }}>
      <Field label="Role"><Input name="role" placeholder="designer" required /></Field>
      <Field label="Hourly cost (INR)" error={f(error, "hourly_cost")}><Input name="hourly_cost" inputMode="decimal" required /></Field>
      <Button variant="secondary" disabled={pending}>Save rate</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function ServiceCostingForm({ serviceId, floor, direct }: { serviceId: string; floor: string; direct: string }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.setServiceCostingAction({ ...o, service_id: serviceId }), undefined, "Saved."); }}>
      <Field label="Floor unit price"><Input name="floor_unit_price" defaultValue={floor} inputMode="decimal" className="w-32" /></Field>
      <Field label="Direct cost / unit"><Input name="direct_cost_per_unit" defaultValue={direct || "0"} inputMode="decimal" className="w-32" /></Field>
      <Button variant="secondary" disabled={pending}>Save</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

// Quotations -------------------------------------------------------------------------
export function QuoteSettingsForm({ q }: { q: { id: string; valid_until: string | null; intro: string | null; terms: string | null; tax_label: string | null; tax_percent: string | null } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.updateQuotationAction({ ...o, id: q.id }), undefined, "Saved."); }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Valid until" error={f(error, "valid_until")}><Input type="date" name="valid_until" defaultValue={q.valid_until ?? ""} /></Field>
        <Field label="Tax label" hint="Exactly as your accountant specifies, e.g. GST"><Input name="tax_label" defaultValue={q.tax_label ?? ""} /></Field>
        <Field label="Tax %" error={f(error, "tax_percent")} hint="Leave blank to show taxes as not included"><Input name="tax_percent" inputMode="decimal" defaultValue={q.tax_percent ?? ""} /></Field>
      </div>
      <Field label="Introduction"><Textarea name="intro" rows={3} defaultValue={q.intro ?? ""} /></Field>
      <Field label="Terms" hint="Enter the terms BBM has approved. NEXORA never writes terms for you."><Textarea name="terms" rows={5} defaultValue={q.terms ?? ""} /></Field>
      <Msg error={error} done={done} />
      <Button variant="secondary" disabled={pending}>Save details</Button>
    </form>
  );
}

export function QuoteItemForm({ quotationId, services }: { quotationId: string; services: { id: string; name: string; description: string | null; pricing_model: string; unit_label: string | null; list_price: string | null }[] }) {
  const { pending, error, run } = useAction();
  const [v, setV] = useState({ service_id: "", name: "", description: "", pricing_model: "monthly", quantity: "1", unit_label: "", unit_price: "", discount: "", complimentary: false });
  const pick = (sid: string) => {
    const s = services.find((x) => x.id === sid);
    setV(s ? { ...v, service_id: sid, name: s.name, description: s.description ?? "", pricing_model: s.pricing_model, unit_label: s.unit_label ?? "", unit_price: s.list_price ?? "" } : { ...v, service_id: "" });
  };
  return (
    <form className="space-y-3 rounded-md border border-line p-3" onSubmit={(e) => { e.preventDefault(); run(() => A.addQuoteItemAction({ ...v, quotation_id: quotationId }), () => setV({ ...v, service_id: "", name: "", description: "", unit_price: "", discount: "", complimentary: false, quantity: "1" })); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="From service catalogue"><Select value={v.service_id} onChange={(e) => pick(e.target.value)}><option value="">Custom line</option>{services.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</Select></Field>
        <Field label="Line name" error={f(error, "name")}><Input value={v.name} onChange={(e) => setV({ ...v, name: e.target.value })} required /></Field>
      </div>
      <Field label="Description"><Input value={v.description} onChange={(e) => setV({ ...v, description: e.target.value })} /></Field>
      <div className="grid gap-3 sm:grid-cols-5">
        <Field label="Billing"><Select value={v.pricing_model} onChange={(e) => setV({ ...v, pricing_model: e.target.value })}>{PRICING_MODELS.map((m) => <option key={m} value={m}>{PRICING_LABELS[m]}</option>)}</Select></Field>
        <Field label="Quantity" error={f(error, "quantity")}><Input inputMode="decimal" value={v.quantity} onChange={(e) => setV({ ...v, quantity: e.target.value })} /></Field>
        <Field label="Unit"><Input value={v.unit_label} onChange={(e) => setV({ ...v, unit_label: e.target.value })} /></Field>
        <Field label="Unit price (INR)" error={f(error, "unit_price")}><Input inputMode="decimal" value={v.unit_price} onChange={(e) => setV({ ...v, unit_price: e.target.value })} required /></Field>
        <Field label="Discount (INR)" error={f(error, "discount")}><Input inputMode="decimal" value={v.discount} onChange={(e) => setV({ ...v, discount: e.target.value })} /></Field>
      </div>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.complimentary} onChange={(e) => setV({ ...v, complimentary: e.target.checked })} /> Complimentary (shown at zero; still costed internally)</label>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add line</Button>
    </form>
  );
}

export function ItemCostForm({ quotationId, c }: { quotationId: string; c: { item_id: string; est_hours: string; hourly_cost: string; direct_expenses: string; vendor_costs: string } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.updateItemCostAction({ ...o, item_id: c.item_id, quotation_id: quotationId }), undefined, "Saved."); }}>
      {([["est_hours", "Hours"], ["hourly_cost", "Rate/h"], ["direct_expenses", "Direct"], ["vendor_costs", "Vendor"]] as const).map(([k, l]) => (
        <Field key={k} label={l}><Input name={k} defaultValue={c[k]} inputMode="decimal" className="w-24" /></Field>
      ))}
      <Button variant="ghost" disabled={pending}>Update cost</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function AcceptForm({ id }: { id: string }) {
  const { pending, error, done, run } = useAction();
  const [ev, setEv] = useState("");
  return (
    <div className="space-y-2">
      <Field label="Acceptance evidence" error={f(error, "evidence")} hint="How and when the client accepted, e.g. email from the client on a date. The accepted version is frozen."><Textarea rows={2} value={ev} onChange={(e) => setEv(e.target.value)} /></Field>
      <Button type="button" disabled={pending} onClick={() => { if (window.confirm("Record acceptance? The quotation will be frozen.")) run(() => A.acceptQuotationAction({ id, evidence: ev }), undefined, "Acceptance recorded."); }}>Record client acceptance</Button>
      <Msg error={error} done={done} />
    </div>
  );
}

export function NewVersionButton({ id, label = "Create new version" }: { id: string; label?: string }) {
  const { pending, error, run, router } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" variant="secondary" disabled={pending} onClick={() => run(() => A.newQuotationVersionAction({ id }), (d) => router.push(`/sales/quotes/${d.id}`))}>{label}</Button>
      <Msg error={error} />
    </span>
  );
}

export function NewQuoteButton({ opportunityId }: { opportunityId: string }) {
  const { pending, error, run, router } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" disabled={pending} onClick={() => run(() => A.createQuotationAction({ opportunity_id: opportunityId }), (d) => router.push(`/sales/quotes/${d.id}`))}>Draft quotation</Button>
      <Msg error={error} />
    </span>
  );
}

export function OrgProfileForm({ initial }: { initial: Record<string, string | null> }) {
  const { pending, error, done, run } = useAction();
  const F = ({ k, label, hint }: { k: string; label: string; hint?: string }): ReactNode => (
    <Field label={label} error={f(error, k)} hint={hint}><Input name={k} defaultValue={initial[k] ?? ""} /></Field>
  );
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.saveOrgProfileAction(o), undefined, "Saved. New PDFs use these details."); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        {F({ k: "brand_name", label: "Brand name" })}{F({ k: "legal_name", label: "Legal name" })}
        {F({ k: "tagline", label: "Tagline" })}{F({ k: "phone", label: "Phone" })}
        {F({ k: "email", label: "Email" })}{F({ k: "website", label: "Website (https)" })}
        {F({ k: "tax_id_label", label: "Tax ID label", hint: "Only if registered, e.g. GSTIN" })}{F({ k: "tax_id", label: "Tax ID" })}
      </div>
      {F({ k: "address", label: "Address", hint: "Leave blank until BBM confirms an address. PDFs never invent one." })}
      <h3 className="pt-2 font-display font-semibold">Invoicing</h3>
      <div className="grid gap-3 sm:grid-cols-2">
        {F({ k: "invoice_prefix", label: "Invoice number prefix", hint: "Invoices are numbered PREFIX/YY-YY/0001 per financial year" })}
      </div>
      <Field label="Payment instructions (bank / UPI), printed on invoices" hint="Exactly as BBM's bank details read"><Textarea name="payment_instructions" rows={3} defaultValue={initial.payment_instructions ?? ""} /></Field>
      <Field label="Default payment terms for new invoices"><Textarea name="default_payment_terms" rows={2} defaultValue={initial.default_payment_terms ?? ""} /></Field>
      <Msg error={error} done={done} />
      <Button disabled={pending}>Save organisation details</Button>
    </form>
  );
}
