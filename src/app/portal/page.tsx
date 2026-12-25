import { redirect } from "next/navigation";
import { getCtx } from "@/server/auth/session";
import { unwrap } from "@/server/context";
import { signOut } from "@/server/auth/actions";
import { Card, Empty } from "@/components/ui";
import { fmtDate } from "@/lib/format";

export const metadata = { title: "Client portal" };

// Client portal: separate from staff permissions. RLS limits a client user to
// their own client record and approved, client-visible documents.
export default async function Portal() {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  if (ctx.user.userType !== "client") redirect("/");
  const client = unwrap(await ctx.supabase.from("clients").select("display_name").eq("id", ctx.user.clientId!).maybeSingle()) as { display_name: string } | null;
  const docs = unwrap(await ctx.supabase.from("documents").select("id,title,category,current_version_no,updated_at").order("updated_at", { ascending: false })) as { id: string; title: string; category: string; current_version_no: number; updated_at: string }[];
  return (
    <main className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between">
        <div><p className="font-display text-2xl font-extrabold">NEXORA</p><p className="text-sm text-muted">{client?.display_name}</p></div>
        <form action={signOut}><button className="text-sm underline">Sign out</button></form>
      </div>
      <Card>
        <h1 className="mb-2 font-display text-lg font-semibold">Approved documents</h1>
        {docs.length === 0 ? <Empty title="Nothing shared with you yet." /> : (
          <ul className="divide-y divide-line text-sm">{docs.map((d) => <li key={d.id} className="py-2">{d.title} <span className="text-xs text-muted">· {d.category.replace(/_/g, " ")} · v{d.current_version_no} · {fmtDate(d.updated_at)}</span></li>)}</ul>
        )}
      </Card>
    </main>
  );
}
