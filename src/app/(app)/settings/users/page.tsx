import { requireStaffPage } from "@/server/auth/session";
import { listUsers } from "@/server/admin/users";
import { unwrap } from "@/server/context";
import { Badge, Card, PageHeader } from "@/components/ui";
import { InviteForm, RevokeInviteButton, UserRowActions } from "@/components/settings";
import { fmtDate } from "@/lib/format";

export const metadata = { title: "Users & invitations" };

export default async function UsersPage() {
  const ctx = await requireStaffPage("users.read");
  const { users, invitations } = await listUsers(ctx);
  const canManage = ctx.user.permissions.has("users.manage");
  const clients = canManage ? (unwrap(await ctx.supabase.from("clients").select("id,display_name").is("archived_at", null).order("display_name")) as { id: string; display_name: string }[]) : [];
  return (
    <>
      <PageHeader title="Users & invitations" description="Invitation only: nobody can register into the BBM workspace without an invitation." />
      {canManage && <Card className="mb-6"><h2 className="mb-3 font-display text-lg font-semibold">Invite someone</h2><InviteForm clients={clients} /></Card>}
      {invitations.length > 0 && (
        <Card className="mb-6">
          <h2 className="mb-2 font-display text-lg font-semibold">Pending invitations</h2>
          <ul className="divide-y divide-line text-sm">{invitations.map((i) => (
            <li key={i.id} className="flex justify-between py-2"><span>{i.email} · {i.role.replace(/_/g, " ")} · expires {fmtDate(i.expires_at)}</span>{canManage && <RevokeInviteButton id={i.id} />}</li>
          ))}</ul>
        </Card>
      )}
      <div className="overflow-x-auto rounded-lg border border-line bg-white">
        <table className="w-full text-sm">
          <thead className="bg-blush text-left text-xs uppercase text-muted"><tr><th className="px-3 py-2">User</th><th className="px-3 py-2">Type</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Roles / actions</th></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id} className="border-t border-line align-top">
              <td className="px-3 py-2"><p className="font-medium">{u.full_name || "—"}</p><p className="text-xs text-muted">{u.email}</p></td>
              <td className="px-3 py-2">{u.user_type}</td>
              <td className="px-3 py-2"><Badge tone={u.status === "active" ? "good" : "bad"}>{u.status}</Badge></td>
              <td className="px-3 py-2">
                {canManage ? <UserRowActions id={u.id} status={u.status} roles={u.roles} canRoles={ctx.user.permissions.has("roles.manage")} isSelf={u.id === ctx.user.id} />
                  : u.roles.map((r) => r.replace(/_/g, " ")).join(", ")}
              </td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
