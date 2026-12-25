import { redirect } from "next/navigation";
import { getCtx } from "@/server/auth/session";
import { unwrap } from "@/server/context";
import { signOut } from "@/server/auth/actions";
import { portalChecklist } from "@/server/clients/clients";
import { Badge, Card, Empty } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { ItemAnswer } from "@/components/clients/client-forms";
import { portalReviews } from "@/server/engagements/engagements";
import { PortalDecisionForm } from "@/components/engagements/engagement-forms";
import { portalInvoices } from "@/server/finance/finance";
import { fmtMoney, humanize } from "@/lib/format";

export const metadata = { title: "Client portal" };

// Client portal: separate from staff permissions. RLS limits a client user to
// their own client record, their onboarding checklist and approved, client-visible documents.
export default async function Portal() {
  const ctx = await getCtx();
  if (!ctx) redirect("/login");
  if (ctx.user.userType !== "client") redirect("/");
  const client = unwrap(await ctx.supabase.from("clients").select("display_name").eq("id", ctx.user.clientId!).maybeSingle()) as { display_name: string } | null;
  const [docs, checklist, reviews, invoices] = await Promise.all([
    ctx.supabase.from("documents").select("id,title,category,current_version_no,updated_at").order("updated_at", { ascending: false }).then(unwrap) as Promise<{ id: string; title: string; category: string; current_version_no: number; updated_at: string }[]>,
    portalChecklist(ctx),
    portalReviews(ctx),
    portalInvoices(ctx),
  ]);
  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-8">
      <div className="mb-2 flex items-center justify-between">
        <div><p className="font-display text-2xl font-extrabold">NEXORA</p><p className="text-sm text-muted">{client?.display_name}</p></div>
        <form action={signOut}><button className="text-sm underline">Sign out</button></form>
      </div>
      {reviews.length > 0 && (
        <Card className="space-y-3">
          <h1 className="font-display text-lg font-semibold">Waiting for your approval</h1>
          <ul className="space-y-3">{reviews.map((r) => (
            <li key={r.id} className="rounded-md border border-line p-3">
              <div className="font-medium">{r.title}</div>
              <p className="text-xs text-muted">{r.engagements?.title}{r.client_decision_due && ` · please decide by ${fmtDate(r.client_decision_due)}`}</p>
              <div className="mt-2"><PortalDecisionForm id={r.id} /></div>
            </li>
          ))}</ul>
        </Card>
      )}
      {checklist && (
        <Card className="space-y-3">
          <h1 className="font-display text-lg font-semibold">Onboarding: what we need from you</h1>
          <p className="text-sm text-muted">Please never send passwords or OTPs here. Where we need access, add BBM as a user or partner on the platform.</p>
          <ul className="space-y-3">
            {checklist.items.map((i) => (
              <li key={i.id} className="rounded-md border border-line p-3">
                <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{i.label}</span><Badge tone={i.status === "verified" ? "good" : i.status === "rejected" ? "bad" : i.status === "submitted" ? "info" : "neutral"}>{i.status === "pending" ? "needed" : i.status.replace("_", " ")}</Badge>{!i.required && <Badge>optional</Badge>}</div>
                {i.help && <p className="text-xs text-muted">{i.help}</p>}
                {i.review_note && <p className="text-xs text-brand-pink">{i.review_note}</p>}
                {["pending", "submitted", "rejected"].includes(i.status) ? <div className="mt-2"><ItemAnswer id={i.id} value={i.value_text} path="/portal" label={i.label} /></div> : i.value_text && <p className="mt-1 whitespace-pre-wrap text-sm">{i.value_text}</p>}
              </li>
            ))}
          </ul>
        </Card>
      )}
      {invoices.length > 0 && (
        <Card>
          <h2 className="mb-2 font-display text-lg font-semibold">Invoices</h2>
          <ul className="space-y-1 text-sm">{invoices.map((i) => (
            <li key={i.id} className="flex flex-wrap items-center gap-2" data-testid="portal-invoice">
              <a className="font-medium underline" href={`/api/finance/invoices/${i.id}/pdf`} target="_blank" rel="noreferrer">{i.number}</a>
              <span>{fmtDate(i.issue_date)}</span><span>{fmtMoney(i.total)}</span>
              {i.status !== "paid" && <span>· balance {fmtMoney(i.balance)}, due {fmtDate(i.due_date)}</span>}
              <Badge tone={i.status === "paid" ? "good" : "warn"}>{humanize(i.status)}</Badge>
            </li>
          ))}</ul>
        </Card>
      )}
      <Card>
        <h2 className="mb-2 font-display text-lg font-semibold">Approved documents</h2>
        {docs.length === 0 ? <Empty title="Nothing shared with you yet." /> : (
          <ul className="divide-y divide-line text-sm">{docs.map((d) => <li key={d.id} className="py-2">{d.title} <span className="text-xs text-muted">· {d.category.replace(/_/g, " ")} · v{d.current_version_no} · {fmtDate(d.updated_at)}</span></li>)}</ul>
        )}
      </Card>
    </main>
  );
}
