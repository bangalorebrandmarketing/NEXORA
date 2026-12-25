import { requireStaffPage } from "@/server/auth/session";
import { unwrap } from "@/server/context";
import { PageHeader } from "@/components/ui";
import { NewLeadForm } from "@/components/crm/new-lead-form";

export const metadata = { title: "New lead" };

export default async function NewLeadPage() {
  const ctx = await requireStaffPage("leads.write");
  const sources = unwrap(await ctx.supabase.from("lead_sources").select("code,name,default_priority").eq("active", true).order("sort_order")) as { code: string; name: string; default_priority: number }[];
  const owners = ctx.user.permissions.has("leads.assign")
    ? (unwrap(await ctx.supabase.from("profiles").select("id,full_name,email").eq("status", "active").eq("user_type", "staff").order("full_name")) as { id: string; full_name: string; email: string }[])
    : [{ id: ctx.user.id, full_name: ctx.user.fullName, email: ctx.user.email }];
  return (
    <>
      <PageHeader title="New lead" description="Manual entry. The source you choose is kept as the lead's original source and never overwritten." />
      <NewLeadForm sources={sources} owners={owners} me={ctx.user.id} />
    </>
  );
}
