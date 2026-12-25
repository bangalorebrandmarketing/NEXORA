"use client";
import { useState } from "react";
import * as A from "@/app/(app)/communications/actions";
import { PURPOSES, PURPOSE_LABELS } from "@/server/comms/schemas";
import { Button, Field, Input, Select, Textarea } from "@/components/ui";
import { f, formObj, Msg, useAction } from "@/components/sales/sales-forms";

type Opt = { id: string; label: string };
interface Tpl { id: string; purpose: string; name: string; subject: string; body: string }

export function EmailDraftForm({ initial, clients, templates, locked, defaultClient }: {
  initial?: { id: string; purpose: string | null; client_id: string | null; engagement_id: string | null; to: string; cc: string; bcc: string; subject: string; body: string };
  clients: Opt[]; templates: Tpl[]; locked?: boolean; defaultClient?: string;
}) {
  const { pending, error, done, run, router } = useAction();
  const [subject, setSubject] = useState(initial?.subject ?? "");
  const [body, setBody] = useState(initial?.body ?? "");
  const [purpose, setPurpose] = useState(initial?.purpose ?? "");
  const [tpl, setTpl] = useState("");
  const apply = (id: string) => {
    setTpl(id);
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    if ((subject || body) && !window.confirm("Replace the subject and message with this template?")) return;
    setSubject(t.subject); setBody(t.body); setPurpose(t.purpose);
  };
  return (
    <form className="space-y-3" onSubmit={(e) => {
      const o = formObj(e);
      run(() => A.saveEmailDraftAction({ ...o, id: initial?.id, template_id: tpl, engagement_id: initial?.engagement_id ?? "" }),
        (d) => { if (!initial) router.push(`/communications/${d.id}`); },
        initial ? "Saved. If it was approved, it now needs approval again." : undefined);
    }}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Client"><Select name="client_id" defaultValue={initial?.client_id ?? defaultClient ?? ""} disabled={locked}><option value="">No client</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</Select></Field>
        <Field label="Purpose"><Select name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)} disabled={locked}><option value="">—</option>{PURPOSES.map((p) => <option key={p} value={p}>{PURPOSE_LABELS[p]}</option>)}</Select></Field>
        <Field label="Start from template" hint={templates.length ? undefined : "No templates yet: BBM writes them in Settings"}><Select value={tpl} onChange={(e) => apply(e.target.value)} disabled={locked || !templates.length}><option value="">—</option>{templates.map((t) => <option key={t.id} value={t.id}>{PURPOSE_LABELS[t.purpose]}: {t.name}</option>)}</Select></Field>
      </div>
      <Field label="To" error={f(error, "to")} hint="Separate addresses with commas"><Input name="to" defaultValue={initial?.to} required disabled={locked} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Cc" error={f(error, "cc")}><Input name="cc" defaultValue={initial?.cc} disabled={locked} /></Field>
        <Field label="Bcc" error={f(error, "bcc")}><Input name="bcc" defaultValue={initial?.bcc} disabled={locked} /></Field>
      </div>
      <Field label="Subject" error={f(error, "subject")}><Input name="subject" value={subject} onChange={(e) => setSubject(e.target.value)} required disabled={locked} /></Field>
      <Field label="Message" error={f(error, "body")} hint="Fill every bracketed placeholder with verified details before submitting. Nothing is sent without approval."><Textarea name="body" rows={12} value={body} onChange={(e) => setBody(e.target.value)} required disabled={locked} /></Field>
      <Msg error={error} done={done} />
      {!locked && <Button disabled={pending}>{initial ? "Save changes" : "Save draft"}</Button>}
    </form>
  );
}

export function AttachmentPicker({ draftId, options }: { draftId: string; options: { kind: "quotation" | "agreement" | "invoice"; ref_id: string; label: string }[] }) {
  const { pending, error, run } = useAction();
  const [pick, setPick] = useState(0);
  if (!options.length) return null;
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Attach a document"><Select value={pick} onChange={(e) => setPick(Number(e.target.value))}>{options.map((o, i) => <option key={o.kind + o.ref_id} value={i}>{o.label}</option>)}</Select></Field>
      <Button type="button" variant="secondary" disabled={pending} onClick={() => run(() => A.addAttachmentAction({ draft_id: draftId, ...options[pick] }))}>Attach</Button>
      <Msg error={error} />
    </div>
  );
}

/** The approver approves exactly the version on screen: its hash travels with the decision. */
export function DecisionForm({ id, hash }: { id: string; hash: string }) {
  const { pending, error, run } = useAction();
  const [note, setNote] = useState("");
  return (
    <div className="space-y-2">
      <Field label="Note (required to send back)" error={f(error, "note")}><Input value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={pending} onClick={() => run(() => A.decideDraftAction({ id, approve: true, note, seen_hash: hash }))}>Approve this version</Button>
        <Button type="button" variant="secondary" disabled={pending} onClick={() => run(() => A.decideDraftAction({ id, approve: false, note, seen_hash: hash }))}>Send back with note</Button>
      </div>
      <Msg error={error} />
    </div>
  );
}

export function SendButton({ id, channel, missing }: { id: string; channel: "email" | "whatsapp"; missing: string[] }) {
  const { pending, error, done, run } = useAction();
  return (
    <div className="space-y-2">
      <Button type="button" disabled={pending} onClick={() => { if (!window.confirm(`Send this ${channel === "email" ? "email" : "WhatsApp message"} now? It goes exactly as approved.`)) return; run(() => A.sendDraftAction({ id }), undefined, "Handed to the provider. Delivery is not confirmed by this."); }}>
        Send approved {channel === "email" ? "email" : "message"}
      </Button>
      {missing.length > 0 && <p className="text-xs text-muted">Awaiting credentials on the server ({missing.join(", ")}): pressing send records the attempt and sends nothing.</p>}
      <Msg error={error} done={done} />
    </div>
  );
}

export function WhatsAppReplyForm({ conversationId, windowOpen }: { conversationId: string; windowOpen: boolean }) {
  const { pending, error, run, router } = useAction();
  return (
    <form className="space-y-2" onSubmit={(e) => { const o = formObj(e); run(() => A.draftWhatsAppReplyAction({ ...o, conversation_id: conversationId }), (d) => router.push(`/communications/${d.id}`)); }}>
      <Field label="Draft a reply" error={f(error, "body")} hint={windowOpen ? "Goes for approval first. Free-form replies are allowed for 24 hours after the customer's last message." : "The 24-hour reply window is closed: only an approved WhatsApp template can be sent, and none is set up yet."}>
        <Textarea name="body" rows={3} required disabled={!windowOpen} />
      </Field>
      <Msg error={error} />
      <Button variant="secondary" disabled={pending || !windowOpen}>Save reply for approval</Button>
    </form>
  );
}

export function TemplateForm({ initial }: { initial?: Tpl }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => { const form = e.currentTarget; const o = formObj(e); run(() => A.saveTemplateAction({ ...o, id: initial?.id ?? "" }), () => { if (!initial) form.reset(); }, "Template saved."); }}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Purpose"><Select name="purpose" defaultValue={initial?.purpose ?? "onboarding"}>{PURPOSES.map((p) => <option key={p} value={p}>{PURPOSE_LABELS[p]}</option>)}</Select></Field>
        <Field label="Template name" error={f(error, "name")}><Input name="name" defaultValue={initial?.name} required /></Field>
      </div>
      <Field label="Subject" error={f(error, "subject")}><Input name="subject" defaultValue={initial?.subject} required /></Field>
      <Field label="Message" error={f(error, "body")} hint="BBM's own wording. Use [brackets] for details staff fill in for each client."><Textarea name="body" rows={8} defaultValue={initial?.body} required /></Field>
      <Msg error={error} done={done} />
      <Button disabled={pending}>{initial ? "Save template" : "Add template"}</Button>
    </form>
  );
}
