import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getAgreement } from "@/server/clients/clients";
import { unwrap } from "@/server/context";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { AgreementBodyEditor, SignatureRecordForm, SignatureRequestForm } from "@/components/clients/client-forms";
import { SmallAction } from "@/components/sales/sales-forms";
import { approveAgreementAction } from "../../clients/actions";

export const metadata = { title: "Agreement" };

export default async function AgreementPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("agreements.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try { data = await getAgreement(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { a, sigs, unresolved } = data;
  const perms = ctx.user.permissions;
  const open = sigs.find((s) => s.status === "requested");
  const signatory = (unwrap(await ctx.supabase.from("client_contacts").select("full_name,email,designation").eq("client_id", a.client_id).eq("is_signatory", true).limit(1)) as { full_name: string; email: string | null; designation: string | null }[])[0];

  return (
    <>
      <PageHeader title={`${a.number ?? "Draft"} · ${a.title}`} description={a.client.legal_name ?? a.client.display_name}
        actions={<>
          <Link href={`/clients/${a.client_id}`} className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">Back to client</Link>
          <a href={`/api/agreements/${a.id}/pdf`} target="_blank" className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">PDF</a>
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={a.status === "signed" ? "good" : a.status === "void" ? "bad" : "info"}>{a.status.replace(/_/g, " ")}</Badge>
        {a.approved_at && <span className="text-sm text-muted">Approved {fmtDateTime(a.approved_at)}</span>}
        {a.signed_at && <span className="text-sm text-muted">Signed {fmtDateTime(a.signed_at)}</span>}
      </div>
      {a.status === "draft" && unresolved.length > 0 && <div className="mb-4"><Alert tone="warn">Fill these before approval: {unresolved.map((u) => `{{${u}}}`).join(", ")}. Add the missing client details or type the wording BBM approves.</Alert></div>}
      {a.status !== "draft" && <div className="mb-4"><Alert tone="info">This version is locked (fingerprint {a.content_sha256?.slice(0, 12)}…). Changes need a new agreement.</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><AgreementBodyEditor id={a.id} body={a.body} editable={a.status === "draft" && perms.has("agreements.write")} /></Card>
        <div className="space-y-4">
          {a.status === "draft" && (
            <Card className="space-y-2"><h2 className="font-display text-base font-semibold">Approval</h2>
              {perms.has("agreements.approve") ? <SmallAction label="Approve agreement" variant="primary" action={approveAgreementAction.bind(null, { id: a.id })} /> : <p className="text-sm text-muted">An admin approves agreements.</p>}
            </Card>
          )}
          {["approved", "sent_for_signature", "signed"].includes(a.status) && (
            <Card className="space-y-3">
              <h2 className="font-display text-base font-semibold">Signature</h2>
              <p className="text-xs text-muted">Signing is recorded manually for now: share the PDF, receive the signed copy, then record it here. An eSign provider can be connected later.</p>
              {sigs.map((s) => (
                <div key={s.id} className="rounded-md border border-line p-2 text-sm">
                  <div className="flex items-center gap-2"><span className="font-medium">{s.signer_name}</span><Badge tone={s.status === "signed" ? "good" : "neutral"}>{s.status}</Badge></div>
                  <div className="text-xs text-muted">{[s.signer_designation, s.signer_email].filter(Boolean).join(" · ")} · requested {fmtDateTime(s.requested_at)}</div>
                  {s.evidence && <p className="text-xs">Evidence: {s.evidence}</p>}
                </div>
              ))}
              {!open && a.status !== "signed" && perms.has("agreements.write") && <SignatureRequestForm agreementId={a.id} signatory={signatory ? { name: signatory.full_name, email: signatory.email ?? "", designation: signatory.designation ?? "" } : undefined} />}
              {open && (perms.has("agreements.approve") ? <SignatureRecordForm requestId={open.id} agreementId={a.id} /> : <p className="text-sm text-muted">An admin records the signed copy.</p>)}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
