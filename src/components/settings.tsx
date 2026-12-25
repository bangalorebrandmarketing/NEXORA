"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { inviteAction, leadSourceAction, permissionAction, revokeInvitationAction, revokeSessionsAction, roleAction, setStatusAction } from "@/app/(app)/settings/actions";
import { Alert, Button, Field, Input, Select } from "@/components/ui";
import type { ActionResult } from "@/lib/result";

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, ok?: (d: T) => string | void) => start(async () => {
    const r = await fn();
    if (!r.ok) return setMsg({ tone: "error", text: r.error.message });
    const t = ok?.(r.data);
    setMsg(t ? { tone: "success", text: t } : null);
    router.refresh();
  });
  return { pending, msg, run };
}

const ROLE_OPTIONS = ["admin", "business_development", "project_manager", "employee", "finance", "client", "super_admin"];

export function InviteForm({ clients }: { clients: { id: string; display_name: string }[] }) {
  const { pending, msg, run } = useRun();
  const [role, setRole] = useState("business_development");
  return (
    <form className="grid gap-3 md:grid-cols-5" action={(f) => run(() => inviteAction(Object.fromEntries(f)), (d) => d.emailSent ? "Invitation sent." : (d as { note?: string }).note ?? "Invitation recorded.")}>
      {msg && <div className="md:col-span-5"><Alert tone={msg.tone}>{msg.text}</Alert></div>}
      <Field label="Full name"><Input name="full_name" required maxLength={200} /></Field>
      <Field label="Email"><Input name="email" type="email" required /></Field>
      <Field label="Role">
        <Select name="role" value={role} onChange={(e) => setRole(e.target.value)}>{ROLE_OPTIONS.map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}</Select>
      </Field>
      <Field label="Client (client users only)">
        <Select name="client_id" disabled={role !== "client"} defaultValue=""><option value="">—</option>{clients.map((c) => <option key={c.id} value={c.id}>{c.display_name}</option>)}</Select>
      </Field>
      <div className="flex items-end"><Button type="submit" disabled={pending}>Send invitation</Button></div>
    </form>
  );
}

export function UserRowActions({ id, status, roles, canRoles, isSelf }: { id: string; status: string; roles: string[]; canRoles: boolean; isSelf: boolean }) {
  const { pending, msg, run } = useRun();
  const [newRole, setNewRole] = useState("");
  return (
    <div className="space-y-1">
      {msg && <Alert tone={msg.tone}>{msg.text}</Alert>}
      <div className="flex flex-wrap gap-2 text-xs">
        {!isSelf && status === "active" && <button className="underline" disabled={pending} onClick={() => window.confirm("Suspend this user? They are signed out everywhere.") && run(() => setStatusAction({ id, status: "suspended" }))}>Suspend</button>}
        {!isSelf && status !== "active" && <button className="underline" disabled={pending} onClick={() => run(() => setStatusAction({ id, status: "active" }))}>Reactivate</button>}
        {!isSelf && <button className="underline" disabled={pending} onClick={() => window.confirm("Sign this user out of all devices?") && run(() => revokeSessionsAction({ id }), () => "Sessions revoked.")}>Revoke sessions</button>}
      </div>
      {canRoles && (
        <div className="flex flex-wrap items-center gap-1 text-xs">
          {roles.map((r) => <button key={r} className="rounded bg-blush px-2 py-0.5" title="Remove role" disabled={pending} onClick={() => window.confirm(`Remove ${r}?`) && run(() => roleAction({ id, role: r, grant: false }))}>{r.replace(/_/g, " ")} ×</button>)}
          <select className="rounded border border-line px-1 py-0.5" value={newRole} onChange={(e) => setNewRole(e.target.value)} aria-label="Add role">
            <option value="">+ role</option>{ROLE_OPTIONS.filter((r) => !roles.includes(r) && r !== "client").map((r) => <option key={r} value={r}>{r.replace(/_/g, " ")}</option>)}
          </select>
          {newRole && <button className="underline" disabled={pending} onClick={() => run(() => roleAction({ id, role: newRole, grant: true }), () => { setNewRole(""); })}>Add</button>}
        </div>
      )}
    </div>
  );
}

export function RevokeInviteButton({ id }: { id: string }) {
  const { pending, run } = useRun();
  return <button className="text-xs underline" disabled={pending} onClick={() => run(() => revokeInvitationAction({ id }))}>Revoke</button>;
}

export function PermissionToggle({ role, permission, granted, editable }: { role: string; permission: string; granted: boolean; editable: boolean }) {
  const { pending, run } = useRun();
  return (
    <input type="checkbox" className="h-4 w-4" checked={granted} disabled={!editable || pending} aria-label={`${role} ${permission}`}
      onChange={(e) => window.confirm(`${e.target.checked ? "Grant" : "Remove"} ${permission} for ${role.replace(/_/g, " ")}?`) && run(() => permissionAction({ role, permission, grant: e.target.checked }))} />
  );
}

export function LeadSourceRow({ code, priority, active }: { code: string; priority: number; active: boolean }) {
  const { pending, msg, run } = useRun();
  const [p, setP] = useState(priority);
  const [a, setA] = useState(active);
  return (
    <div className="flex items-center gap-2">
      <Input type="number" min={1} max={9} value={p} onChange={(e) => setP(Number(e.target.value))} className="w-20" aria-label="Default priority" />
      <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={a} onChange={(e) => setA(e.target.checked)} /> Active</label>
      <Button variant="secondary" disabled={pending || (p === priority && a === active)} onClick={() => run(() => leadSourceAction({ code, default_priority: p, active: a }), () => "Saved")}>Save</Button>
      {msg && <span className={msg.tone === "error" ? "text-xs text-brand-pink" : "text-xs text-emerald-700"}>{msg.text}</span>}
    </div>
  );
}
