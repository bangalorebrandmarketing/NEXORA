"use client";
import { useState } from "react";
import * as A from "@/app/(app)/engagements/actions";
import { COMMITMENT_KINDS, FREQUENCIES, UNUSED_LABELS, UNUSED_POLICIES } from "@/server/engagements/schemas";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Msg, f, formObj, useAction } from "@/components/sales/sales-forms";

const kindLabel = (k: string) => k.replace(/_/g, " ");

export function NewEngagementForm({ clientId, quotationId, defaultTitle }: { clientId: string; quotationId?: string | null; defaultTitle: string }) {
  const { pending, error, run, router } = useAction();
  const [type, setType] = useState<"one_time" | "retainer">("retainer");
  const [freq, setFreq] = useState("monthly");
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.createEngagementAction({ ...o, client_id: clientId, quotation_id: quotationId ?? "" }), (d) => router.push(`/engagements/${d.id}`)); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Engagement title" error={f(error, "title")}><Input name="title" defaultValue={defaultTitle} required /></Field>
        <Field label="Engagement type"><Select name="type" value={type} onChange={(e) => setType(e.target.value as "one_time" | "retainer")}><option value="retainer">Retainer (recurring periods)</option><option value="one_time">One-time project</option></Select></Field>
        <Field label="Start date" error={f(error, "start_date")}><Input type="date" name="start_date" required /></Field>
        <Field label={type === "retainer" ? "Contract end date" : "Original due date"} error={f(error, "original_end_date")}><Input type="date" name="original_end_date" required /></Field>
        {type === "retainer" && <>
          <Field label="Period frequency" error={f(error, "period_frequency")}><Select name="period_frequency" value={freq} onChange={(e) => setFreq(e.target.value)}>{FREQUENCIES.map((x) => <option key={x} value={x}>{x}</option>)}</Select></Field>
          {freq === "custom" && <Field label="Custom period length (days)" error={f(error, "custom_period_days")}><Input type="number" name="custom_period_days" min={7} max={366} /></Field>}
          <Field label="Unused deliverables policy" error={f(error, "unused_policy")} hint="As written in the agreement. There is no default.">
            <Select name="unused_policy" defaultValue=""><option value="">Choose from the agreement</option>{UNUSED_POLICIES.map((p) => <option key={p} value={p}>{UNUSED_LABELS[p]}</option>)}</Select>
          </Field>
          <Field label="Billing frequency"><Input name="billing_frequency" placeholder="As agreed" /></Field>
        </>}
        <Field label="Payment condition before start" hint="As agreed, e.g. the advance in the accepted quotation"><Input name="payment_condition" /></Field>
      </div>
      {type === "retainer" && <Field label="Renewal rule"><Textarea name="renewal_rule" rows={2} /></Field>}
      <Field label="Scope"><Textarea name="scope" rows={3} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Exclusions"><Textarea name="exclusions" rows={2} /></Field>
        <Field label="Acceptance criteria"><Textarea name="acceptance_criteria" rows={2} /></Field>
      </div>
      <Msg error={error} />
      <Button disabled={pending}>Create engagement draft</Button>
    </form>
  );
}

export function CommitmentForm({ engagementId, services = [] }: { engagementId: string; services?: { id: string; label: string }[] }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addCommitmentAction({ ...o, engagement_id: engagementId }), () => form.reset()); }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Deliverable" error={f(error, "name")}><Input name="name" placeholder="Social post" required /></Field>
        <Field label="Kind"><Select name="kind">{COMMITMENT_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</Select></Field>
        <Field label="Service" hint="Its task template generates the work"><Select name="service_id"><option value="">—</option>{services.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</Select></Field>
        <Field label="Quantity per period" error={f(error, "quantity")}><Input type="number" name="quantity" min={1} max={500} defaultValue={1} required /></Field>
        <Field label="Due" hint="Spread evenly, or a set number of days from the period start or end">
          <Select name="due_anchor" defaultValue="spread"><option value="spread">Spread across the period</option><option value="period_start">Days after period start</option><option value="period_end">Days after period end</option></Select>
        </Field>
        <Field label="Offset days"><Input type="number" name="due_offset_days" min={-60} max={60} defaultValue={0} /></Field>
        <Field label="Client review days"><Input type="number" name="review_days" min={0} max={30} defaultValue={2} /></Field>
      </div>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add commitment</Button>
    </form>
  );
}

export function DeliverableForm({ engagementId }: { engagementId: string }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addDeliverableAction({ ...o, engagement_id: engagementId }), () => form.reset()); }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Deliverable title" error={f(error, "title")}><Input name="title" required /></Field>
        <Field label="Kind"><Select name="kind">{COMMITMENT_KINDS.map((k) => <option key={k} value={k}>{kindLabel(k)}</option>)}</Select></Field>
        <Field label="Due date" error={f(error, "original_due_date")}><Input type="date" name="original_due_date" required /></Field>
      </div>
      <Field label="Acceptance criteria"><Input name="acceptance" /></Field>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add deliverable</Button>
    </form>
  );
}

export function MarkSignedForm({ id, agreements }: { id: string; agreements: { id: string; label: string }[] }) {
  const { pending, error, run } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.markSignedAction({ id, agreement_id: o.agreement_id })); }}>
      <Field label="Signed agreement"><Select name="agreement_id">{agreements.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}</Select></Field>
      <Button disabled={pending}>Mark engagement signed</Button>
      <Msg error={error} />
    </form>
  );
}

export function PaymentConditionForm({ id }: { id: string }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const o = formObj(e); run(() => A.confirmPaymentAction({ id, evidence: o.evidence })); }}>
      <Field label="How the condition was met" error={f(error, "evidence")} hint="Payment reference and date. Invoices and payments are linked in Finance."><Input name="evidence" required /></Field>
      <Msg error={error} />
      <Button disabled={pending}>Confirm payment condition</Button>
    </form>
  );
}

export function StaffDecisionForm({ id, engagementId }: { id: string; engagementId: string }) {
  const { pending, error, run } = useAction();
  const [approve, setApprove] = useState(true);
  return (
    <form className="space-y-2" onSubmit={(e) => { const o = formObj(e); run(() => A.clientDecisionAction({ id, engagement_id: engagementId, approve, note: o.note })); }}>
      <Field label="Client decision" hint="Record what the client said, and how (email, call, date)"><Input name="note" required /></Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} onClick={() => setApprove(true)}>Client approved</Button>
        <Button type="submit" variant="secondary" disabled={pending} onClick={() => setApprove(false)}>Client asked for changes</Button>
      </div>
      <Msg error={error} />
    </form>
  );
}

export function PortalDecisionForm({ id }: { id: string }) {
  const { pending, error, done, run } = useAction();
  const [approve, setApprove] = useState(true);
  return (
    <form className="space-y-2" onSubmit={(e) => { const o = formObj(e); run(() => A.portalDecisionAction({ id, approve, note: o.note }), undefined, "Thank you, your decision is recorded."); }}>
      <Field label="Comments" hint="Required if you want changes"><Textarea name="note" rows={2} /></Field>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending} onClick={() => setApprove(true)}>Approve</Button>
        <Button type="submit" variant="secondary" disabled={pending} onClick={() => setApprove(false)}>Request changes</Button>
      </div>
      <Msg error={error} done={done} />
    </form>
  );
}

export function DelayForm({ engagementId, deliverables }: { engagementId: string; deliverables: { id: string; title: string }[] }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.recordDelayAction({ ...o, engagement_id: engagementId }), () => form.reset()); }}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Delay cause"><Select name="cause"><option value="client_inputs_late">Client inputs late</option><option value="client_approval_late">Client approval late</option><option value="internal">Internal</option><option value="vendor">Vendor</option><option value="other">Other</option></Select></Field>
        <Field label="Deliverable affected"><Select name="deliverable_id"><option value="">Whole engagement</option>{deliverables.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}</Select></Field>
        <Field label="Days late" error={f(error, "days_late")}><Input type="number" name="days_late" min={0} max={365} required /></Field>
        <Field label="Proposed new date"><Input type="date" name="proposed_new_date" /></Field>
      </div>
      <Field label="What happened" error={f(error, "description")}><Textarea name="description" rows={2} required /></Field>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Record delay</Button>
    </form>
  );
}

export function AmendmentForm({ engagementId, options }: { engagementId: string; options: string[] }) {
  const { pending, error, done, run } = useAction();
  const [kind, setKind] = useState(options[0] ?? "pause");
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.amendAction({ ...o, kind, engagement_id: engagementId }), () => form.reset(), "Amendment recorded."); }}>
      <div className="grid gap-2 sm:grid-cols-3">
        <Field label="Amendment"><Select name="kind_select" value={kind} onChange={(e) => setKind(e.target.value)}>{options.map((o) => <option key={o} value={o}>{o.replace("_", " ")}</option>)}</Select></Field>
        <Field label="Effective date" error={f(error, "effective_date")}><Input type="date" name="effective_date" required /></Field>
        {(kind === "renewal" || kind === "date_change") && <Field label="New end date" error={f(error, "new_end_date")}><Input type="date" name="new_end_date" required /></Field>}
      </div>
      <Field label="Reason" error={f(error, "reason")}><Textarea name="reason" rows={2} required /></Field>
      <Field label="Evidence" hint="Signed amendment, email reference"><Input name="evidence" /></Field>
      <Msg error={error} done={done} />
      <Button variant="secondary" disabled={pending}>Record authorised amendment</Button>
    </form>
  );
}
