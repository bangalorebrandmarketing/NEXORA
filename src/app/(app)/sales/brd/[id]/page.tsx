import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getBrd } from "@/server/sales/sales";
import { brdContentSchema } from "@/server/sales/schemas";
import { AppError } from "@/lib/result";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/format";
import { BrdEditor, DecisionForm, SmallAction } from "@/components/sales/sales-forms";
import { submitBrdAction, withdrawBrdAction } from "../../actions";

export const metadata = { title: "BRD" };

export default async function BrdPage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("sales.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let b;
  try { b = await getBrd(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const perms = ctx.user.permissions;
  const content = brdContentSchema.parse(b.content ?? {});
  const editable = b.status === "draft" && perms.has("sales.write");
  return (
    <>
      <PageHeader title={`BRD v${b.version}: ${b.opportunity?.title ?? ""}`} description={b.opportunity?.lead?.company_name ?? b.opportunity?.lead?.contact_name ?? undefined}
        actions={<>
          <Link href={`/sales/${b.opportunity_id}`} className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">Back to opportunity</Link>
          <a href={`/api/sales/brd/${b.id}/pdf`} target="_blank" className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">PDF</a>
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={b.status === "approved" ? "good" : b.status === "rejected" ? "bad" : b.status === "submitted" ? "info" : "neutral"}>{b.status}</Badge>
        {b.submitted_at && <span className="text-sm text-muted">Submitted {fmtDateTime(b.submitted_at)}</span>}
        {b.decided_at && <span className="text-sm text-muted">Decided {fmtDateTime(b.decided_at)}</span>}
      </div>
      {b.status === "rejected" && <div className="mb-4"><Alert tone="warn">Rejected: {b.rejection_reason}. Start a new version from the opportunity page.</Alert></div>}
      {["approved", "superseded"].includes(b.status) && <div className="mb-4"><Alert tone="info">This version is locked. Changes need a new version.</Alert></div>}
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2"><BrdEditor id={b.id} content={content} editable={editable} /></Card>
        <div className="space-y-4">
          {b.status === "draft" && perms.has("sales.write") && (
            <Card className="space-y-2"><h2 className="font-display text-base font-semibold">Submit for approval</h2>
              <p className="text-sm text-muted">Save first. Objectives, scope and at least one deliverable are required.</p>
              <SmallAction label="Submit for approval" variant="primary" action={submitBrdAction.bind(null, { id: b.id })} />
            </Card>
          )}
          {b.status === "submitted" && (
            <Card className="space-y-3">
              <h2 className="font-display text-base font-semibold">Approval</h2>
              {perms.has("brd.approve") ? <DecisionForm kind="brd" id={b.id} /> : <p className="text-sm text-muted">Waiting for an authorised approver.</p>}
              {perms.has("sales.write") && <SmallAction label="Withdraw to draft" variant="ghost" action={withdrawBrdAction.bind(null, { id: b.id })} />}
            </Card>
          )}
        </div>
      </div>
    </>
  );
}
