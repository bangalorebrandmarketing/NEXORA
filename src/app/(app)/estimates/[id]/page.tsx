import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { draftQuotationsFor, getEstimate, getSettings, rateCard } from "@/server/estimator/estimator";
import { AppError } from "@/lib/result";
import { Badge, Card, LinkButton, PageHeader } from "@/components/ui";
import { fmtDate } from "@/lib/format";
import { EstimateBuilder, type BuilderLine } from "@/components/estimator/estimate-builder";
import { CopyToQuoteForm, EstimateMetaForm } from "@/components/estimator/estimate-forms";
import { SmallAction } from "@/components/sales/sales-forms";
import * as A from "../actions";

export const metadata = { title: "Estimate" };

export default async function EstimatePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("sales.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try { data = await getEstimate(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { e, lines } = data;
  const [card, settings] = await Promise.all([rateCard(ctx), getSettings(ctx)]);
  const write = ctx.user.permissions.has("sales.write");
  const open = e.status === "draft" || e.status === "shared";
  const editable = write && open;
  const quotes = editable ? await draftQuotationsFor(ctx, e.lead_id) : [];
  const initial: BuilderLine[] = lines.map((l) => ({
    key: l.id, block_id: l.block_id, block_title: l.block_title, kind: l.kind, estimator_service_id: l.estimator_service_id, source_id: l.source_id,
    label: l.label, unit: l.unit, quantity: Number(l.quantity), hours_per_unit: Number(l.hours_per_unit), price_per_unit: Number(l.price_per_unit),
    billing: l.billing, complimentary: l.complimentary,
    help: card.services.flatMap((s) => s.drivers).find((d) => d.id === l.source_id)?.help ?? null,
  }));
  return (
    <>
      <PageHeader
        title={`${e.number} · ${e.prepared_for}`}
        description={`${e.title}. Valid until ${e.valid_until ? fmtDate(e.valid_until) : "not set"}. An estimate is not a quotation; the agreed price is confirmed in a quotation.`}
        actions={<div className="flex flex-wrap items-center gap-2">
          <Badge tone={e.status === "converted" ? "good" : e.status === "shared" ? "info" : "neutral"}>{e.status}</Badge>
          <LinkButton href={`/api/estimates/${e.id}/pdf`}>Client PDF</LinkButton>
          <LinkButton href={`/api/estimates/${e.id}/pdf?hours=0`} variant="ghost">PDF without hours</LinkButton>
        </div>}
      />
      {e.lead && <p className="mb-3 text-sm">Lead: <Link className="underline" href={`/leads/${e.lead.id}`}>{e.lead.company_name ?? e.lead.contact_name}</Link></p>}
      {e.quotation_id && <p className="mb-3 text-sm">Copied into <Link className="underline" href={`/sales/quotes/${e.quotation_id}`}>a quotation</Link>.</p>}
      <EstimateBuilder
        estimateId={e.id} editable={editable} services={card.services} generalAddons={card.generalAddons} initialLines={initial}
        initialAdjustment={Number(e.adjustment)} taxPercent={e.tax_percent === null ? null : Number(e.tax_percent)} taxLabel={e.tax_label}
        hourlyRate={Number(settings.hourly_rate)} ratesConfirmed={settings.rates_confirmed}
      />
      {write && (
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {open && <Card className="space-y-2"><h2 className="font-display text-base font-semibold">Details</h2><EstimateMetaForm e={e} /></Card>}
          <Card className="space-y-3">
            <h2 className="font-display text-base font-semibold">Next steps</h2>
            <div className="flex flex-wrap gap-2">
              {e.status === "draft" && <SmallAction label="Mark as shared with client" action={A.setEstimateStatusAction.bind(null, { id: e.id, status: "shared" })} />}
              {e.status === "shared" && <SmallAction label="Back to draft" action={A.setEstimateStatusAction.bind(null, { id: e.id, status: "draft" })} />}
              {open && <SmallAction label="Archive" variant="ghost" confirm="Archive this estimate? It can no longer be edited." action={A.setEstimateStatusAction.bind(null, { id: e.id, status: "archived" })} />}
              <SmallAction label="Duplicate" action={A.duplicateEstimateAction.bind(null, { id: e.id })} okMsg="Copy created. Find it in Estimates." />
            </div>
            {editable && <CopyToQuoteForm estimateId={e.id} quotes={quotes} />}
          </Card>
        </div>
      )}
    </>
  );
}
