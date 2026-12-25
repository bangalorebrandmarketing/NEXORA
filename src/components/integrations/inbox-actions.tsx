"use client";
import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { assignAction, classifyAction, createLeadAction, linkLeadAction, markReadAction, optOutAction } from "@/app/(app)/inbox/actions";
import { Alert, Button, Field, Input, Select, Textarea } from "@/components/ui";
import type { ActionResult } from "@/lib/result";

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, ok?: (d: T) => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return setError(r.error.message);
      setError(null);
      ok?.(r.data);
      router.refresh();
    });
  return { pending, error, run };
}

export function MarkReadOnOpen({ id, unread, canManage }: { id: string; unread: number; canManage: boolean }) {
  const { run } = useRun();
  useEffect(() => {
    if (canManage && unread > 0) run(() => markReadAction({ id }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);
  return null;
}

const LABELS: Record<string, string> = { unreviewed: "Unreviewed", prospect: "Prospect", client: "Client", vendor: "Vendor", spam: "Spam", personal: "Personal" };

export function ContactControls(p: {
  conversationId: string; contactId: string; classification: string; optedOut: boolean; assignedTo: string | null;
  staff: { id: string; full_name: string | null }[]; leadId: string | null; profileName: string | null;
  matches: { id: string; contact_name: string | null; company_name: string | null; status: string }[]; canCreateLead: boolean;
}) {
  const { pending, error, run } = useRun();
  const router = useRouter();
  const [showCreate, setShowCreate] = useState(false);
  return (
    <div className="space-y-4">
      {error && <Alert tone="error">{error}</Alert>}
      <Field label="Classification" htmlFor="classification" hint="A person decides. Nothing is classified automatically.">
        <Select id="classification" value={p.classification} disabled={pending}
          onChange={(e) => run(() => classifyAction({ conversationId: p.conversationId, contactId: p.contactId, classification: e.target.value }))}>
          {Object.entries(LABELS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </Select>
      </Field>
      <Field label="Assigned to" htmlFor="assign">
        <Select id="assign" value={p.assignedTo ?? ""} disabled={pending}
          onChange={(e) => run(() => assignAction({ id: p.conversationId, userId: e.target.value || null }))}>
          <option value="">Unassigned</option>
          {p.staff.map((s) => <option key={s.id} value={s.id}>{s.full_name ?? "Unnamed"}</option>)}
        </Select>
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={p.optedOut} disabled={pending}
          onChange={(e) => run(() => optOutAction({ conversationId: p.conversationId, contactId: p.contactId, optedOut: e.target.checked }))} />
        Opted out of business-initiated messages
      </label>

      <div className="border-t border-line pt-4">
        <h3 className="mb-2 text-sm font-semibold">Lead</h3>
        {p.leadId ? (
          <Link className="underline" href={`/leads/${p.leadId}`}>Open linked lead</Link>
        ) : (
          <div className="space-y-3">
            {p.matches.length > 0 && (
              <div>
                <p className="text-sm text-muted">Same phone number as these leads. Check before linking:</p>
                <ul className="mt-1 space-y-1">{p.matches.map((m) => (
                  <li key={m.id} className="flex items-center justify-between gap-2 text-sm">
                    <Link className="underline" href={`/leads/${m.id}`}>{m.contact_name ?? m.company_name ?? "Lead"}</Link>
                    <Button variant="secondary" disabled={pending} onClick={() => run(() => linkLeadAction({ conversationId: p.conversationId, contactId: p.contactId, leadId: m.id }))}>Link</Button>
                  </li>
                ))}</ul>
              </div>
            )}
            {p.canCreateLead && !showCreate && <Button variant="secondary" onClick={() => setShowCreate(true)}>Create lead from this chat</Button>}
            {showCreate && (
              <form className="space-y-2" action={(f) => run(
                () => createLeadAction({ conversationId: p.conversationId, contactId: p.contactId, contact_name: f.get("contact_name"), requirement: f.get("requirement") }),
                (d) => router.push(`/leads/${(d as { id: string }).id}`),
              )}>
                <Field label="Contact name" htmlFor="contact_name"><Input id="contact_name" name="contact_name" defaultValue={p.profileName ?? ""} maxLength={200} /></Field>
                <Field label="Requirement" htmlFor="requirement"><Textarea id="requirement" name="requirement" rows={3} maxLength={4000} /></Field>
                <div className="flex gap-2"><Button type="submit" disabled={pending}>Create lead</Button><Button type="button" variant="ghost" onClick={() => setShowCreate(false)}>Cancel</Button></div>
              </form>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
