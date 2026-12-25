import { requireStaffPage } from "@/server/auth/session";
import { unwrap } from "@/server/context";
import { PageHeader } from "@/components/ui";
import { PermissionToggle } from "@/components/settings";

export const metadata = { title: "Roles & permissions" };
const ROLES = ["super_admin", "admin", "business_development", "project_manager", "employee", "finance", "client"];

export default async function RolesPage() {
  const ctx = await requireStaffPage("users.read");
  const rows = unwrap(await ctx.supabase.from("role_permissions").select("role,permission")) as { role: string; permission: string }[];
  const perms = [...new Set(rows.map((r) => r.permission))].sort();
  const has = new Set(rows.map((r) => `${r.role}:${r.permission}`));
  const editable = ctx.user.roles.includes("super_admin");
  return (
    <>
      <PageHeader title="Roles & permissions" description={editable ? "Changes take effect immediately and are audited. The database enforces these through RLS." : "Read only. Only a super admin can change the matrix."} />
      <div className="overflow-x-auto rounded-lg border border-line bg-white">
        <table className="text-sm">
          <thead className="bg-blush text-xs text-muted"><tr><th className="sticky left-0 bg-blush px-3 py-2 text-left">Permission</th>{ROLES.map((r) => <th key={r} className="px-2 py-2">{r.replace(/_/g, " ")}</th>)}</tr></thead>
          <tbody>{perms.map((p) => (
            <tr key={p} className="border-t border-line">
              <td className="sticky left-0 bg-white px-3 py-1 font-mono text-xs">{p}</td>
              {ROLES.map((r) => <td key={r} className="px-2 py-1 text-center"><PermissionToggle role={r} permission={p} granted={has.has(`${r}:${p}`)} editable={editable && !(r === "super_admin" && p === "roles.manage")} /></td>)}
            </tr>
          ))}</tbody>
        </table>
      </div>
    </>
  );
}
