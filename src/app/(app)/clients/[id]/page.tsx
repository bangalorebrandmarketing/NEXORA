import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getClient, listTemplates } from "@/server/clients/clients";
import { TEMPLATE_LABELS } from "@/server/clients/schemas";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDate, fmtDateTime, humanize } from "@/lib/format";
import { listEngagements } from "@/server/engagements/engagements";
import { NewEngagementForm } from "@/components/engagements/engagement-forms";
import { ClientProfileForm, CompleteChecklistButton, ContactForm, GenerateChecklistButton, ItemAnswer, ItemReview, NewAgreementForm } from "@/components/clients/client-forms";

export const metadata = { title: "Client" };
const tone = (s: string) => (s === "verified" || s === "signed" ? "good" : s === "rejected" || s === "void" ? "bad" : s === "submitted" || s === "sent_for_signature" ? "info" : "neutral") as "good" | "bad" | "info" | "neutral";

export default async function ClientPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("clients.read_assigned");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try { data = await getClient(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { client, contacts, checklist, items, agreements } = data;
  const perms = ctx.user.permissions;
  const canEdit = perms.has("clients.write") || perms.has("onboarding.manage");
  const onboard = perms.has("onboarding.manage");
  const templates = perms.has("agreements.write") ? (await listTemplates(ctx)).filter((t) => t.status === "active") : [];
  const engagements = perms.has("engagements.read") ? await listEngagements(ctx, client.id) : [];
  const path = `/clients/${client.id}`;
  const done = items.filter((i) => ["verified", "not_applicable"].includes(i.status)).length;

  return (
    <>
      <PageHeader title={client.display_name} description={[client.legal_name, `Client since ${fmtDate(client.created_at)}`].filter(Boolean).join(" · ")} />
      <div className="mb-4 flex gap-2"><Badge tone="info">{client.status}</Badge>{client.source_quotation_id && <Link className="text-sm underline" href={`/sales/quotes/${client.source_quotation_id}`}>Accepted quotation</Link>}</div>
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">Onboarding checklist</h2>
            {!checklist ? (
              <>
                <p className="text-sm text-muted">The checklist asks only for what this client needs, based on entity type, GST and PO status and the services they bought. Confirm those in the client details first.</p>
                {onboard && <GenerateChecklistButton clientId={client.id} />}
              </>
            ) : (
              <>
                <p className="text-sm">{done} of {items.length} items done · {checklist.status}</p>
                <ul className="space-y-3">
                  {items.map((i) => (
                    <li key={i.id} className="rounded-md border border-line p-3">
                      <div className="flex flex-wrap items-center gap-2"><span className="font-medium">{i.label}</span><Badge tone={tone(i.status)}>{i.status.replace("_", " ")}</Badge>{!i.required && <Badge>optional</Badge>}{i.kind === "file" && <Badge>file</Badge>}</div>
                      {i.help && <p className="text-xs text-muted">{i.help}</p>}
                      {i.value_text && <p className="mt-1 whitespace-pre-wrap text-sm">{i.value_text}</p>}
                      {i.review_note && <p className="text-xs text-brand-pink">{i.review_note}</p>}
                      {i.kind === "file" && <p className="text-xs text-muted">File uploads go to private storage once the hosted Supabase project is connected. Until then, note where the file is.</p>}
                      {checklist.status === "open" && onboard && (
                        <div className="mt-2 space-y-2">
                          {!["verified", "not_applicable"].includes(i.status) && <ItemAnswer id={i.id} value={i.value_text} path={path} label={i.label} />}
                          {i.status !== "verified" && <ItemReview id={i.id} clientId={client.id} />}
                        </div>
                      )}
                      {i.reviewed_at && <p className="text-xs text-muted">Reviewed {fmtDateTime(i.reviewed_at)}</p>}
                    </li>
                  ))}
                </ul>
                {checklist.status === "open" && onboard && <CompleteChecklistButton id={checklist.id} clientId={client.id} />}
              </>
            )}
          </Card>
          <Card className="space-y-3">
            <h2 className="font-display text-lg font-semibold">Agreements</h2>
            <ul className="space-y-1 text-sm">
              {agreements.map((a) => <li key={a.id} className="flex flex-wrap items-center gap-2"><Link className="font-medium underline" href={`/agreements/${a.id}`}>{a.number ?? "Draft"} · {a.title}</Link><Badge tone={tone(a.status)}>{a.status.replace(/_/g, " ")}</Badge></li>)}
              {agreements.length === 0 && <li className="text-muted">No agreements yet.</li>}
            </ul>
            {perms.has("agreements.write") && (templates.length ? <NewAgreementForm clientId={client.id} templates={templates.map((t) => ({ id: t.id, label: `${TEMPLATE_LABELS[t.kind as keyof typeof TEMPLATE_LABELS]}: ${t.name} v${t.version}` }))} />
              : <Alert tone="info">No active agreement template yet. An admin adds BBM’s approved wording in Settings → Agreement templates.</Alert>)}
          </Card>
          {perms.has("engagements.read") && (
            <Card className="space-y-3">
              <h2 className="font-display text-lg font-semibold">Engagements</h2>
              <ul className="space-y-1 text-sm">
                {engagements.map((g) => <li key={g.id} className="flex flex-wrap items-center gap-2"><Link className="font-medium underline" href={`/engagements/${g.id}`}>{g.title}</Link><Badge>{g.type === "retainer" ? "retainer" : "one-time"}</Badge><Badge tone={g.status === "active" ? "good" : "info"}>{humanize(g.status)}</Badge></li>)}
                {engagements.length === 0 && <li className="text-muted">No engagements yet.</li>}
              </ul>
              {perms.has("engagements.write") && (
                <details className="rounded-md border border-line p-3"><summary className="cursor-pointer text-sm font-medium">New engagement</summary>
                  <div className="mt-3"><NewEngagementForm clientId={client.id} quotationId={client.source_quotation_id} defaultTitle={`${client.display_name} engagement`} /></div>
                </details>
              )}
            </Card>
          )}
        </div>
        <div className="space-y-4">
          <Card className="space-y-2">
            <h2 className="font-display text-base font-semibold">Client details</h2>
            {canEdit ? <ClientProfileForm c={client} /> : <p className="text-sm">{client.legal_name}</p>}
          </Card>
          <Card className="space-y-2">
            <h2 className="font-display text-base font-semibold">Contacts</h2>
            <ul className="space-y-1 text-sm">{contacts.map((p) => (
              <li key={p.id}><span className="font-medium">{p.full_name}</span>{p.designation && `, ${p.designation}`} {p.is_signatory && <Badge tone="info">signatory</Badge>} {p.is_billing && <Badge>billing</Badge>}<div className="text-xs text-muted">{[p.email, p.phone_e164].filter(Boolean).join(" · ")}</div></li>
            ))}</ul>
            {canEdit && <ContactForm clientId={client.id} />}
          </Card>
        </div>
      </div>
    </>
  );
}
