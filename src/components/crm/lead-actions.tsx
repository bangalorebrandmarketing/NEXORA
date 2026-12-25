"use client";
import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  addNoteAction, assignLeadAction, completeFollowupAction, createFollowupAction, logCallAction,
  qualifyAction, reopenAction, rescheduleFollowupAction, setStatusAction, updateLeadAction,
} from "@/app/(app)/leads/actions";
import { CALL_OUTCOMES, OUTCOME_LABELS, QUALIFICATION_CRITERIA, STATUS_LABELS, MANUAL_STATUSES, POST_QUALIFICATION_STATUSES, type CallOutcome, type LeadStatus } from "@/server/crm/schemas";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import { fromLocalInput, toLocalInput } from "@/lib/format";
import { telHref } from "@/lib/phone";
import type { ActionResult } from "@/lib/result";

function useAction() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<{ message: string; fields: Record<string, string[]> } | null>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, onOk?: (d: T) => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) { setError({ message: r.error.message, fields: r.error.fieldErrors ?? {} }); return; }
      setError(null);
      onOk?.(r.data);
      router.refresh();
    });
  return { pending, error, run, setError };
}

const needsNotes = (o: CallOutcome) => ["connected", "interested", "not_interested", "no_answer", "switched_off", "busy"].includes(o);
const needsDate = (o: CallOutcome) => ["no_answer", "switched_off", "busy", "call_back_requested"].includes(o);

/** Opens the dialler and a call-outcome dialog that stays open until saved or explicitly cancelled. */
export function CallButton({ leadId, phone }: { leadId: string; phone: string | null }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<CallOutcome>("connected");
  const [notes, setNotes] = useState("");
  const [next, setNext] = useState("");
  const [requestId, setRequestId] = useState("");
  const { pending, error, run, setError } = useAction();

  useEffect(() => {
    if (!open) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [open]);

  function openDialog() {
    setRequestId(crypto.randomUUID());
    setOutcome("connected"); setNotes(""); setNext(""); setError(null);
    setOpen(true);
    ref.current?.showModal();
  }
  function close(force = false) {
    if (!force && notes.trim() && !window.confirm("Discard these call notes?")) return;
    setOpen(false);
    ref.current?.close();
  }
  function save() {
    run(() => logCallAction({
      lead_id: leadId, outcome, notes: notes || undefined, phone_dialled: phone ?? undefined,
      next_followup_at: next ? fromLocalInput(next) : undefined, client_request_id: requestId,
    }), () => close(true));
  }

  return (
    <>
      {phone ? (
        <a href={telHref(phone)} onClick={openDialog} className="inline-flex min-h-10 items-center rounded-md bg-ink px-4 text-sm font-medium text-white">Call</a>
      ) : null}
      <Button variant="secondary" type="button" onClick={openDialog}>Log call outcome</Button>
      <dialog ref={ref} onCancel={(e) => { e.preventDefault(); close(); }} className="w-full max-w-md rounded-lg p-0 backdrop:bg-ink/40">
        <div className="space-y-4 p-5">
          <h2 className="font-display text-lg font-semibold">Call outcome</h2>
          <p className="text-xs text-muted">A phone call&apos;s result can&apos;t be detected automatically. Record what happened. An answered call does not qualify a lead.</p>
          {error && <Alert tone="error">{error.message}</Alert>}
          <Field label="Outcome" htmlFor="outcome">
            <Select id="outcome" value={outcome} onChange={(e) => setOutcome(e.target.value as CallOutcome)}>
              {CALL_OUTCOMES.map((o) => <option key={o} value={o}>{OUTCOME_LABELS[o]}</option>)}
            </Select>
          </Field>
          <Field label={needsNotes(outcome) ? (outcome === "not_interested" ? "Reason (required)" : "Notes (required)") : "Notes"} htmlFor="notes" error={error?.fields.notes}>
            <Textarea id="notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
          </Field>
          <Field label={needsDate(outcome) ? (outcome === "call_back_requested" ? "Call back at (required)" : "Retry at (required)") : "Next follow-up (optional)"} htmlFor="next" error={error?.fields.next_followup_at}>
            <Input id="next" type="datetime-local" value={next} min={toLocalInput(new Date())} onChange={(e) => setNext(e.target.value)} />
          </Field>
          {outcome === "wrong_number" && <Alert tone="warn">The lead&apos;s phone will be flagged for correction.</Alert>}
          {outcome === "not_interested" && <Alert tone="info">After saving, you can mark the lead Lost or move it to Nurture.</Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="ghost" type="button" onClick={() => close()}>Cancel</Button>
            <Button type="button" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save outcome"}</Button>
          </div>
        </div>
      </dialog>
    </>
  );
}

export function StatusControl({ leadId, status, qualified }: { leadId: string; status: LeadStatus; qualified: boolean }) {
  const [value, setValue] = useState<LeadStatus>(status);
  const [reason, setReason] = useState("");
  const { pending, error, run } = useAction();
  const options = [...MANUAL_STATUSES, ...(qualified ? POST_QUALIFICATION_STATUSES : [])] as LeadStatus[];
  const reopenable = ["lost", "archived", "nurture"].includes(status);
  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error.message}</Alert>}
      <div className="flex flex-wrap gap-2">
        <Select value={value} onChange={(e) => setValue(e.target.value as LeadStatus)} aria-label="Status" className="max-w-56">
          {!options.includes(status) && <option value={status}>{STATUS_LABELS[status]}</option>}
          {options.map((s) => <option key={s} value={s}>{STATUS_LABELS[s]}</option>)}
        </Select>
        {(value === "lost" || reopenable) && <Input placeholder={reopenable && value === status ? "Reason to reopen" : "Reason"} value={reason} onChange={(e) => setReason(e.target.value)} className="max-w-64" />}
        <Button variant="secondary" disabled={pending || value === status} onClick={() => run(() => setStatusAction({ id: leadId, status: value, reason }))}>Change status</Button>
        {reopenable && <Button variant="secondary" disabled={pending || !reason.trim()} onClick={() => run(() => reopenAction({ id: leadId, reason }))}>Reopen</Button>}
      </div>
      {!qualified && <p className="text-xs text-muted">Qualified and later stages unlock after a qualification review is approved.</p>}
    </div>
  );
}

export function AssignControl({ leadId, ownerId, owners, canAssign, me }: { leadId: string; ownerId: string | null; owners: { id: string; label: string }[]; canAssign: boolean; me: string }) {
  const [value, setValue] = useState(ownerId ?? "");
  const { pending, error, run } = useAction();
  if (!canAssign) {
    return ownerId ? null : <Button variant="secondary" disabled={pending} onClick={() => run(() => assignLeadAction({ id: leadId, owner_id: me }))}>Assign to me</Button>;
  }
  return (
    <div className="flex gap-2">
      {error && <Alert tone="error">{error.message}</Alert>}
      <Select value={value} onChange={(e) => setValue(e.target.value)} aria-label="Owner" className="max-w-56">
        <option value="">Unassigned</option>
        {owners.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
      </Select>
      <Button variant="secondary" disabled={pending || value === (ownerId ?? "")} onClick={() => run(() => assignLeadAction({ id: leadId, owner_id: value || null }))}>Assign</Button>
    </div>
  );
}

export function NoteForm({ leadId }: { leadId: string }) {
  const [body, setBody] = useState("");
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error.message}</Alert>}
      <Textarea rows={2} placeholder="Add a note (never paste passwords)" value={body} onChange={(e) => setBody(e.target.value)} maxLength={4000} aria-label="Note" />
      <Button variant="secondary" disabled={pending || !body.trim()} onClick={() => run(() => addNoteAction({ id: leadId, body }), () => setBody(""))}>Add note</Button>
    </div>
  );
}

export function FollowupForm({ leadId }: { leadId: string }) {
  const [due, setDue] = useState("");
  const [kind, setKind] = useState("call");
  const [note, setNote] = useState("");
  const [reminder, setReminder] = useState("30");
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-2">
      {error && <Alert tone="error">{error.message}</Alert>}
      <div className="grid grid-cols-2 gap-2">
        <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} aria-label="Due" />
        <Select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Type">
          <option value="call">Call</option><option value="email">Email</option><option value="meeting">Meeting</option><option value="whatsapp">WhatsApp</option><option value="other">Other</option>
        </Select>
        <Input placeholder="Note" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Note" />
        <Select value={reminder} onChange={(e) => setReminder(e.target.value)} aria-label="Reminder">
          <option value="0">No reminder</option><option value="15">15 min before</option><option value="30">30 min before</option><option value="60">1 hour before</option><option value="1440">1 day before</option>
        </Select>
      </div>
      <Button variant="secondary" disabled={pending || !due} onClick={() => run(() => createFollowupAction({ lead_id: leadId, due_at: fromLocalInput(due), kind, note: note || undefined, reminder_minutes_before: reminder }), () => { setDue(""); setNote(""); })}>Schedule follow-up</Button>
    </div>
  );
}

export function FollowupRowActions({ id, path }: { id: string; path: string }) {
  const [mode, setMode] = useState<"idle" | "done" | "move">("idle");
  const [text, setText] = useState("");
  const [due, setDue] = useState("");
  const { pending, error, run } = useAction();
  return (
    <div className="space-y-1">
      {error && <Alert tone="error">{error.message}</Alert>}
      {mode === "idle" && (
        <div className="flex gap-2 text-xs">
          <button className="underline" onClick={() => setMode("done")}>Complete</button>
          <button className="underline" onClick={() => setMode("move")}>Reschedule</button>
        </div>
      )}
      {mode === "done" && (
        <div className="flex gap-2">
          <Input placeholder="Outcome note" value={text} onChange={(e) => setText(e.target.value)} className="min-h-8 py-1 text-xs" />
          <Button className="min-h-8 px-2 text-xs" disabled={pending} onClick={() => run(() => completeFollowupAction({ id, outcome_note: text || undefined, path }))}>Save</Button>
          <button className="text-xs underline" onClick={() => setMode("idle")}>Cancel</button>
        </div>
      )}
      {mode === "move" && (
        <div className="flex gap-2">
          <Input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} className="min-h-8 py-1 text-xs" />
          <Button className="min-h-8 px-2 text-xs" disabled={pending || !due} onClick={() => run(() => rescheduleFollowupAction({ id, due_at: fromLocalInput(due), path }))}>Move</Button>
          <button className="text-xs underline" onClick={() => setMode("idle")}>Cancel</button>
        </div>
      )}
    </div>
  );
}

export function QualificationForm({ leadId }: { leadId: string }) {
  const [criteria, setCriteria] = useState<Record<string, boolean>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [reason, setReason] = useState("");
  const { pending, error, run } = useAction();
  const allMet = QUALIFICATION_CRITERIA.every(([k]) => criteria[k]);
  const submit = (decision: "approved" | "rejected" | "needs_more_info") =>
    run(() => qualifyAction({ lead_id: leadId, decision, criteria, criteria_notes: notes, reason: reason || undefined }));
  return (
    <div className="space-y-3">
      {error && <Alert tone="error">{error.message}</Alert>}
      <p className="text-xs text-muted">Only you, as an authorised reviewer, can qualify this lead. Tick a criterion only when you have evidence for it.</p>
      <ul className="space-y-2">
        {QUALIFICATION_CRITERIA.map(([k, label]) => (
          <li key={k} className="grid grid-cols-[auto_1fr] items-start gap-2">
            <input id={`c-${k}`} type="checkbox" className="mt-1 h-4 w-4" checked={!!criteria[k]} onChange={(e) => setCriteria({ ...criteria, [k]: e.target.checked })} />
            <div>
              <label htmlFor={`c-${k}`} className="text-sm font-medium">{label}</label>
              <Input placeholder="Evidence / note" value={notes[k] ?? ""} onChange={(e) => setNotes({ ...notes, [k]: e.target.value })} className="mt-1 min-h-8 py-1 text-xs" />
            </div>
          </li>
        ))}
      </ul>
      <Field label="Decision reason" htmlFor="q-reason" hint="Required to reject or ask for more information."><Textarea id="q-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button disabled={pending || !allMet} onClick={() => { if (window.confirm("Approve this lead as Qualified? This is recorded with your name.")) submit("approved"); }}>Approve as qualified</Button>
        <Button variant="secondary" disabled={pending || !reason.trim()} onClick={() => submit("needs_more_info")}>Needs more info</Button>
        <Button variant="danger" disabled={pending || !reason.trim()} onClick={() => { if (window.confirm("Reject and mark this lead Lost?")) submit("rejected"); }}>Reject</Button>
      </div>
    </div>
  );
}

export function EditLeadForm({ lead }: { lead: { id: string; contact_name: string | null; company_name: string | null; phone_raw: string | null; email: string | null; website: string | null; location: string | null; industry: string | null; requirement: string | null; priority: number; tags: string[] } }) {
  const [open, setOpen] = useState(false);
  const { pending, error, run } = useAction();
  if (!open) return <button className="text-sm underline" onClick={() => setOpen(true)}>Edit details</button>;
  return (
    <form className="grid gap-3 md:grid-cols-2" action={(f) => {
      const o = Object.fromEntries(f) as Record<string, string>;
      run(() => updateLeadAction({ ...o, id: lead.id, tags: (o.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean) }), () => setOpen(false));
    }}>
      {error && <div className="md:col-span-2"><Alert tone="error">{error.message}</Alert></div>}
      <Field label="Contact name" error={error?.fields.contact_name}><Input name="contact_name" defaultValue={lead.contact_name ?? ""} /></Field>
      <Field label="Company"><Input name="company_name" defaultValue={lead.company_name ?? ""} /></Field>
      <Field label="Phone" error={error?.fields.phone}><Input name="phone" defaultValue={lead.phone_raw ?? ""} inputMode="tel" /></Field>
      <Field label="Email" error={error?.fields.email}><Input name="email" type="email" defaultValue={lead.email ?? ""} /></Field>
      <Field label="Website"><Input name="website" defaultValue={lead.website ?? ""} /></Field>
      <Field label="Location"><Input name="location" defaultValue={lead.location ?? ""} /></Field>
      <Field label="Industry"><Input name="industry" defaultValue={lead.industry ?? ""} /></Field>
      <Field label="Priority (1 highest)"><Input name="priority" type="number" min={1} max={9} defaultValue={lead.priority} /></Field>
      <div className="md:col-span-2"><Field label="Tags"><Input name="tags" defaultValue={lead.tags.join(", ")} /></Field></div>
      <div className="md:col-span-2"><Field label="Requirement"><Textarea name="requirement" rows={3} defaultValue={lead.requirement ?? ""} /></Field></div>
      <div className="flex gap-2 md:col-span-2"><Button type="submit" disabled={pending}>Save</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button></div>
    </form>
  );
}
