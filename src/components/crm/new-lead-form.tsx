"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createLeadAction } from "@/app/(app)/leads/actions";
import { Alert, Button, Card, Field, Input, Select, Textarea } from "@/components/ui";

export function NewLeadForm({ sources, owners, me }: { sources: { code: string; name: string; default_priority: number }[]; owners: { id: string; full_name: string; email: string }[]; me: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [dups, setDups] = useState<{ id: string; candidate: string }[] | null>(null);

  function submit(form: FormData) {
    const o = Object.fromEntries(form) as Record<string, string>;
    const payload = {
      ...o,
      tags: (o.tags ?? "").split(",").map((t) => t.trim()).filter(Boolean),
      consent_marketing: o.consent_marketing === "on",
      priority: o.priority || undefined,
    };
    start(async () => {
      const r = await createLeadAction(payload);
      if (!r.ok) { setErrors(r.error.fieldErrors ?? {}); setMessage(r.error.message); return; }
      if (r.data.possibleDuplicates.length) {
        setDups(r.data.possibleDuplicates.map((d) => ({ id: r.data.id, candidate: d.candidate_lead_id })));
        setMessage(null);
        return;
      }
      router.push(`/leads/${r.data.id}`);
    });
  }

  if (dups) {
    return (
      <Card className="space-y-3">
        <Alert tone="warn">Lead saved. It matches {dups.length} existing lead{dups.length > 1 ? "s" : ""} by phone or email. Nothing was merged; review it in Duplicate review.</Alert>
        <ul className="list-disc pl-5 text-sm">{dups.map((d) => <li key={d.candidate}><Link className="underline" href={`/leads/${d.candidate}`}>Existing lead</Link></li>)}</ul>
        <div className="flex gap-2"><Link className="underline" href={`/leads/${dups[0].id}`}>Open the new lead</Link><Link className="underline" href="/leads/duplicates">Duplicate review</Link></div>
      </Card>
    );
  }

  return (
    <form action={submit} className="space-y-4">
      {message && <Alert tone="error">{message}</Alert>}
      <Card className="grid gap-4 md:grid-cols-2">
        <Field label="Contact name" htmlFor="contact_name" error={errors.contact_name}><Input id="contact_name" name="contact_name" maxLength={200} /></Field>
        <Field label="Company" htmlFor="company_name" error={errors.company_name}><Input id="company_name" name="company_name" maxLength={200} /></Field>
        <Field label="Phone" htmlFor="phone" hint="Indian numbers can be typed with or without +91." error={errors.phone}><Input id="phone" name="phone" inputMode="tel" maxLength={40} /></Field>
        <Field label="Email" htmlFor="email" error={errors.email}><Input id="email" name="email" type="email" maxLength={254} /></Field>
        <Field label="Website" htmlFor="website" error={errors.website}><Input id="website" name="website" maxLength={300} /></Field>
        <Field label="Location" htmlFor="location" error={errors.location}><Input id="location" name="location" maxLength={200} /></Field>
        <Field label="Industry" htmlFor="industry" error={errors.industry}><Input id="industry" name="industry" maxLength={120} /></Field>
        <Field label="Tags" htmlFor="tags" hint="Comma separated." error={errors.tags}><Input id="tags" name="tags" /></Field>
        <div className="md:col-span-2"><Field label="Requirement" htmlFor="requirement" error={errors.requirement}><Textarea id="requirement" name="requirement" rows={3} maxLength={4000} /></Field></div>
      </Card>
      <Card className="grid gap-4 md:grid-cols-3">
        <Field label="Original source" htmlFor="source" error={errors.source}>
          <Select id="source" name="source" defaultValue="manual" required>
            {sources.map((s) => <option key={s.code} value={s.code}>{s.name} (priority {s.default_priority})</option>)}
          </Select>
        </Field>
        <Field label="Source detail" htmlFor="source_detail" hint="e.g. referrer, event, ad name" error={errors.source_detail}><Input id="source_detail" name="source_detail" /></Field>
        <Field label="Priority override" htmlFor="priority" hint="Blank = source default. 1 is highest." error={errors.priority}><Input id="priority" name="priority" type="number" min={1} max={9} /></Field>
        <Field label="Campaign" htmlFor="campaign_name" error={errors.campaign_name}><Input id="campaign_name" name="campaign_name" /></Field>
        <Field label="Owner" htmlFor="owner_id" error={errors.owner_id}>
          <Select id="owner_id" name="owner_id" defaultValue={me}>
            <option value="">Unassigned</option>
            {owners.map((o) => <option key={o.id} value={o.id}>{o.full_name || o.email}</option>)}
          </Select>
        </Field>
        <div className="flex items-end gap-2 pb-2">
          <input id="consent_marketing" name="consent_marketing" type="checkbox" className="h-4 w-4" />
          <label htmlFor="consent_marketing" className="text-sm">Marketing consent given</label>
        </div>
      </Card>
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Save lead"}</Button>
        <Link href="/leads" className="inline-flex items-center px-3 text-sm underline">Cancel</Link>
      </div>
    </form>
  );
}
