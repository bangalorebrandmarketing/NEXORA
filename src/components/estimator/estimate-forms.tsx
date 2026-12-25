"use client";
import * as A from "@/app/(app)/estimates/actions";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { formObj, f, Msg, useAction } from "@/components/sales/sales-forms";

export function NewEstimateForm({ leadId, defaultFor }: { leadId?: string; defaultFor?: string }) {
  const { pending, error, run, router } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.createEstimateAction({ ...o, lead_id: leadId ?? "" }), (d) => router.push(`/estimates/${(d as { id: string }).id}`)); }}>
      <Field label="Prepared for" error={f(error, "prepared_for")} hint="Client or company name as it should appear on the estimate">
        <Input name="prepared_for" defaultValue={defaultFor} required maxLength={200} />
      </Field>
      <Field label="Title" error={f(error, "title")}><Input name="title" defaultValue="Service estimate" required maxLength={200} /></Field>
      <Button disabled={pending} data-testid="create-estimate">Start estimate</Button>
      <Msg error={error} />
    </form>
  );
}

export function EstimateMetaForm({ e }: { e: { id: string; title: string; prepared_for: string; notes: string | null; valid_until: string | null; tax_percent: string | null } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(ev) => { const o = formObj(ev); run(() => A.updateEstimateMetaAction({ ...o, id: e.id }), undefined, "Saved."); }}>
      <Field label="Prepared for" error={f(error, "prepared_for")}><Input name="prepared_for" defaultValue={e.prepared_for} required /></Field>
      <Field label="Title" error={f(error, "title")}><Input name="title" defaultValue={e.title} required /></Field>
      <Field label="Valid until"><Input type="date" name="valid_until" defaultValue={e.valid_until ?? ""} /></Field>
      <Field label="Tax %" hint="Leave empty to show the estimate without tax" error={f(error, "tax_percent")}><Input name="tax_percent" inputMode="decimal" defaultValue={e.tax_percent ?? ""} /></Field>
      <Field label="Notes for the client" hint="Printed on the estimate"><Textarea name="notes" rows={3} defaultValue={e.notes ?? ""} maxLength={4000} /></Field>
      <Button variant="secondary" disabled={pending}>Save details</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function CopyToQuoteForm({ estimateId, quotes }: { estimateId: string; quotes: { id: string; version: number; opportunity: { title: string } }[] }) {
  const { pending, error, done, run, router } = useAction();
  if (quotes.length === 0) return <p className="text-xs text-muted">No draft quotation to copy into. Draft one from an opportunity (after its BRD is approved), then come back.</p>;
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(ev) => { const o = formObj(ev); if (!window.confirm("Copy every line into this draft quotation? The estimate is then closed.")) return; run(() => A.copyEstimateToQuotationAction({ id: estimateId, quotation_id: o.quotation_id }), (d) => router.push(`/sales/quotes/${(d as { quotation_id: string }).quotation_id}`), "Copied."); }}>
      <Field label="Draft quotation">
        <Select name="quotation_id" required>{quotes.map((q) => <option key={q.id} value={q.id}>{q.opportunity.title} (v{q.version})</option>)}</Select>
      </Field>
      <Button variant="secondary" disabled={pending}>Copy into quotation</Button>
      <Msg error={error} done={done} />
    </form>
  );
}
