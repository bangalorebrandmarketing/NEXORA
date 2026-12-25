"use client";
import { useState } from "react";
import * as A from "@/app/(app)/clients/actions";
import { ENTITY_LABELS, ENTITY_TYPES, TEMPLATE_KINDS, TEMPLATE_LABELS } from "@/server/clients/schemas";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { Msg, f, formObj, useAction } from "@/components/sales/sales-forms";

export function ConvertButton({ quotationId }: { quotationId: string }) {
  const { pending, error, run, router } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" disabled={pending} onClick={() => run(() => A.convertToClientAction({ quotation_id: quotationId }), (d) => router.push(`/clients/${d.id}`))}>Convert to client</Button>
      <Msg error={error} />
    </span>
  );
}

const yn = (v: boolean | null) => (v === true ? "yes" : v === false ? "no" : "");
export function ClientProfileForm({ c }: { c: { id: string; display_name: string; legal_name: string | null; entity_type: string | null; gst_registered: boolean | null; gstin: string | null; pan: string | null; po_required: boolean; billing_address: string | null; website: string | null; social_links: string | null } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const o = formObj(e); run(() => A.updateClientAction({ ...o, id: c.id }), undefined, "Client details saved."); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Display name" error={f(error, "display_name")}><Input name="display_name" defaultValue={c.display_name} required /></Field>
        <Field label="Legal name" error={f(error, "legal_name")} hint="Exactly as registered"><Input name="legal_name" defaultValue={c.legal_name ?? ""} /></Field>
        <Field label="Entity type"><Select name="entity_type" defaultValue={c.entity_type ?? ""}><option value="">Not confirmed</option>{ENTITY_TYPES.map((t) => <option key={t} value={t}>{ENTITY_LABELS[t]}</option>)}</Select></Field>
        <Field label="GST registered?"><Select name="gst_registered" defaultValue={yn(c.gst_registered)}><option value="">Not confirmed</option><option value="yes">Yes</option><option value="no">No</option></Select></Field>
        <Field label="GSTIN" error={f(error, "gstin")}><Input name="gstin" defaultValue={c.gstin ?? ""} /></Field>
        <Field label="PAN" error={f(error, "pan")}><Input name="pan" defaultValue={c.pan ?? ""} /></Field>
        <Field label="Website" error={f(error, "website")}><Input name="website" defaultValue={c.website ?? ""} /></Field>
        <Field label="Social links" hint="One per line"><Textarea name="social_links" rows={2} defaultValue={c.social_links ?? ""} /></Field>
      </div>
      <Field label="Billing address"><Textarea name="billing_address" rows={2} defaultValue={c.billing_address ?? ""} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="po_required" defaultChecked={c.po_required} /> Client needs a purchase order before invoicing</label>
      <Msg error={error} done={done} />
      <Button disabled={pending}>Save client details</Button>
    </form>
  );
}

export function ContactForm({ clientId }: { clientId: string }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.addContactAction({ ...o, client_id: clientId }), () => form.reset()); }}>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Contact name" error={f(error, "full_name")}><Input name="full_name" required /></Field>
        <Field label="Designation"><Input name="designation" /></Field>
        <Field label="Contact email" error={f(error, "email")}><Input name="email" type="email" /></Field>
        <Field label="Contact phone" error={f(error, "phone_e164")}><Input name="phone_e164" placeholder="+91..." /></Field>
      </div>
      <div className="flex gap-4 text-sm">
        <label className="flex items-center gap-2"><input type="checkbox" name="is_signatory" /> Authorised signatory</label>
        <label className="flex items-center gap-2"><input type="checkbox" name="is_billing" /> Billing contact</label>
      </div>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending}>Add contact</Button>
    </form>
  );
}

export function GenerateChecklistButton({ clientId }: { clientId: string }) {
  const { pending, error, run } = useAction();
  return (
    <span className="inline-flex flex-col gap-1">
      <Button type="button" disabled={pending} onClick={() => run(() => A.generateChecklistAction({ client_id: clientId }))}>Generate onboarding checklist</Button>
      <Msg error={error} />
    </span>
  );
}

export function ItemAnswer({ id, value, path, label }: { id: string; value: string | null; path: string; label: string }) {
  const { pending, error, done, run } = useAction();
  const [v, setV] = useState(value ?? "");
  return (
    <div className="space-y-1">
      <Textarea aria-label={`Answer: ${label}`} rows={2} value={v} onChange={(e) => setV(e.target.value)} />
      {f(error, "value_text") && <p className="text-xs text-brand-pink" role="alert">{f(error, "value_text")!.join(" ")}</p>}
      <Button type="button" variant="secondary" disabled={pending || !v.trim()} onClick={() => run(() => A.answerItemAction({ id, value_text: v, path }), undefined, "Submitted.")}>Submit</Button>
      <Msg error={error} done={done} />
    </div>
  );
}

export function ItemReview({ id, clientId }: { id: string; clientId: string }) {
  const { pending, error, run } = useAction();
  const [note, setNote] = useState("");
  const go = (status: "verified" | "rejected" | "not_applicable") => run(() => A.reviewItemAction({ id, client_id: clientId, status, review_note: note || undefined }));
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Input aria-label="Review note" placeholder="Note (required to reject)" value={note} onChange={(e) => setNote(e.target.value)} className="w-56" />
      <Button type="button" variant="secondary" disabled={pending} onClick={() => go("verified")}>Verify</Button>
      <Button type="button" variant="ghost" disabled={pending} onClick={() => go("rejected")}>Reject</Button>
      <Button type="button" variant="ghost" disabled={pending} onClick={() => go("not_applicable")}>Not needed</Button>
      <Msg error={error} />
    </div>
  );
}

export function CompleteChecklistButton({ id, clientId }: { id: string; clientId: string }) {
  const { pending, error, run } = useAction();
  return <span className="inline-flex flex-col gap-1"><Button type="button" disabled={pending} onClick={() => run(() => A.completeChecklistAction({ id, client_id: clientId }))}>Mark onboarding complete</Button><Msg error={error} /></span>;
}

export function NewAgreementForm({ clientId, templates }: { clientId: string; templates: { id: string; label: string }[] }) {
  const { pending, error, run, router } = useAction();
  return (
    <form className="flex flex-wrap items-end gap-2" onSubmit={(e) => { const o = formObj(e); run(() => A.createAgreementAction({ ...o, client_id: clientId }), (d) => router.push(`/agreements/${d.id}`)); }}>
      <Field label="Template"><Select name="template_id" required>{templates.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}</Select></Field>
      <Field label="Agreement title" error={f(error, "title")}><Input name="title" defaultValue="Memorandum of Understanding" required /></Field>
      <Button disabled={pending || templates.length === 0}>Generate draft</Button>
      <Msg error={error} />
    </form>
  );
}

export function AgreementBodyEditor({ id, body, editable }: { id: string; body: string; editable: boolean }) {
  const { pending, error, done, run } = useAction();
  const [v, setV] = useState(body);
  return (
    <div className="space-y-2">
      <Textarea aria-label="Agreement text" rows={24} value={v} readOnly={!editable} onChange={(e) => setV(e.target.value)} className="font-mono text-xs" />
      {editable && <><Msg error={error} done={done} /><Button type="button" disabled={pending} onClick={() => run(() => A.saveAgreementBodyAction({ id, body: v }), undefined, "Saved.")}>Save text</Button></>}
    </div>
  );
}

export function SignatureRequestForm({ agreementId, signatory }: { agreementId: string; signatory?: { name: string; email: string; designation: string } }) {
  const { pending, error, run } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const o = formObj(e); run(() => A.requestSignatureAction({ ...o, agreement_id: agreementId })); }}>
      <Field label="Signer name" error={f(error, "signer_name")}><Input name="signer_name" defaultValue={signatory?.name} required /></Field>
      <Field label="Signer email"><Input name="signer_email" type="email" defaultValue={signatory?.email} /></Field>
      <Field label="Signer designation"><Input name="signer_designation" defaultValue={signatory?.designation} /></Field>
      <Msg error={error} />
      <Button disabled={pending}>Request signature</Button>
    </form>
  );
}

export function SignatureRecordForm({ requestId, agreementId }: { requestId: string; agreementId: string }) {
  const { pending, error, run } = useAction();
  const [ev, setEv] = useState("");
  const go = (outcome: "signed" | "declined" | "cancelled") => { if (outcome !== "signed" || window.confirm("Record this agreement as signed? It cannot be changed afterwards.")) run(() => A.recordSignatureAction({ request_id: requestId, agreement_id: agreementId, outcome, evidence: ev })); };
  return (
    <div className="space-y-2">
      <Field label="Signature evidence" error={f(error, "evidence")} hint="Who signed, on what date, and how the signed copy reached BBM."><Textarea rows={2} value={ev} onChange={(e) => setEv(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pending} onClick={() => go("signed")}>Record as signed</Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={() => go("declined")}>Declined</Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={() => go("cancelled")}>Cancel request</Button>
      </div>
      <Msg error={error} />
    </div>
  );
}

export function TemplateForm() {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.createTemplateAction(o), () => form.reset(), "Template saved as a draft."); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind"><Select name="kind">{TEMPLATE_KINDS.map((k) => <option key={k} value={k}>{TEMPLATE_LABELS[k]}</option>)}</Select></Field>
        <Field label="Template name" error={f(error, "name")}><Input name="name" required /></Field>
      </div>
      <Field label="Template text" error={f(error, "body")} hint="Paste BBM's approved wording. Lines starting with ## become headings in the PDF. Use placeholders from the list."><Textarea name="body" rows={14} className="font-mono text-xs" required /></Field>
      <Field label="Notes (who approved this wording)"><Input name="notes" /></Field>
      <Msg error={error} done={done} />
      <Button disabled={pending}>Save template draft</Button>
    </form>
  );
}
