"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { dismissDuplicateAction, mergeAction } from "@/app/(app)/leads/actions";
import { Alert, Button, Input, Select } from "@/components/ui";

export function DuplicateActions({ suggestionId, a, b }: { suggestionId: string; a: { id: string; label: string }; b: { id: string; label: string } }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [keep, setKeep] = useState(a.id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState<string | null>(null);
  const merged = keep === a.id ? b : a;
  return (
    <div className="mt-3 space-y-2">
      {error && <Alert tone="error">{error}</Alert>}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm">Keep</span>
        <Select value={keep} onChange={(e) => setKeep(e.target.value)} className="max-w-56" aria-label="Lead to keep">
          <option value={a.id}>{a.label}</option><option value={b.id}>{b.label}</option>
        </Select>
        <Input placeholder="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} className="max-w-64" />
        <Button disabled={pending} onClick={() => {
          if (!window.confirm(`Merge "${merged.label}" into the kept lead? Its calls, follow-ups and timeline move over; it is archived, not deleted.`)) return;
          start(async () => { const r = await mergeAction({ survivor_id: keep, merged_id: merged.id, reason: reason || undefined }); if (!r.ok) setError(r.error.message); else router.refresh(); });
        }}>Merge</Button>
        <Button variant="secondary" disabled={pending} onClick={() => start(async () => { const r = await dismissDuplicateAction({ id: suggestionId }); if (!r.ok) setError(r.error.message); else router.refresh(); })}>Not a duplicate</Button>
      </div>
    </div>
  );
}
