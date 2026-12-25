import Link from "next/link";
import { notFound } from "next/navigation";
import { requireStaffPage } from "@/server/auth/session";
import { getQuotation, listServices } from "@/server/sales/sales";
import { PRICING_LABELS } from "@/server/sales/schemas";
import { AppError } from "@/lib/result";
import { unwrap } from "@/server/context";
import { ConvertButton } from "@/components/clients/client-forms";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { fmtDate, fmtDateTime, fmtMoney } from "@/lib/format";
import { AcceptForm, DecisionForm, ItemCostForm, NewVersionButton, QuoteItemForm, QuoteSettingsForm, SmallAction } from "@/components/sales/sales-forms";
import { declineQuotationAction, markQuotationSentAction, removeQuoteItemAction, submitQuotationAction, withdrawQuotationAction } from "../../actions";

export const metadata = { title: "Quotation" };

export default async function QuotePage({ params }: { params: Promise<{ id: string }> }) {
  const ctx = await requireStaffPage("sales.read");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  let data;
  try { data = await getQuotation(ctx, id); } catch (e) { if (e instanceof AppError && e.code === "not_found") notFound(); throw e; }
  const { q, items, costs } = data;
  const perms = ctx.user.permissions;
  const write = perms.has("sales.write");
  const internal = perms.has("pricing.internal");
  const draft = q.status === "draft";
  const services = draft && write ? await listServices(ctx, { activeOnly: true }) : [];
  const costOf = (itemId: string) => costs.find((c) => c.item_id === itemId);
  const totalCost = costs.reduce((a, c) => a + Number(c.internal_cost), 0);
  const net = Number(q.subtotal) - Number(q.discount_total);
  const contribution = net - totalCost;
  const lead = q.opportunity?.lead;
  const clientId = q.status === "accepted"
    ? ((unwrap(await ctx.supabase.from("clients").select("id").eq("source_quotation_id", q.id).limit(1)) as { id: string }[])[0]?.id ?? null)
    : null;

  return (
    <>
      <PageHeader title={`Quotation ${q.number ?? "(draft)"} · v${q.version}`} description={`${q.opportunity?.title ?? ""} · ${lead?.company_name ?? lead?.contact_name ?? ""}`}
        actions={<>
          <Link href={`/sales/${q.opportunity_id}`} className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">Back to opportunity</Link>
          <a href={`/api/sales/quotes/${q.id}/pdf`} target="_blank" className="inline-flex min-h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium">{["approved", "sent", "accepted"].includes(q.status) ? "PDF" : "Draft PDF"}</a>
        </>} />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Badge tone={["approved", "accepted"].includes(q.status) ? "good" : ["rejected", "declined"].includes(q.status) ? "bad" : "info"}>{q.status}</Badge>
        {q.valid_until && <span className="text-sm text-muted">Valid until {fmtDate(q.valid_until)}</span>}
        {q.approved_at && <span className="text-sm text-muted">Approved {fmtDateTime(q.approved_at)}</span>}
        {q.accepted_at && <span className="text-sm text-muted">Accepted {fmtDateTime(q.accepted_at)}</span>}
      </div>
      {q.rejection_reason && q.status === "rejected" && <div className="mb-4"><Alert tone="warn">Rejected: {q.rejection_reason}</Alert></div>}
      {q.status === "accepted" && <div className="mb-4"><Alert tone="success">Accepted and frozen. Evidence: {q.acceptance_evidence}. Changes go through a change request.</Alert></div>}
      {!draft && q.status !== "accepted" && <div className="mb-4"><Alert tone="info">Only drafts can be edited. Create a new version to change prices or scope.</Alert></div>}

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <Card className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="bg-blush text-left"><tr><th className="p-3">Item</th><th className="p-3">Billing</th><th className="p-3 text-right">Qty</th><th className="p-3 text-right">Rate</th><th className="p-3 text-right">Amount</th>{internal && <th className="p-3 text-right">Internal cost</th>}<th /></tr></thead>
              <tbody>
                {items.map((i) => {
                  const c = costOf(i.id);
                  const belowFloor = c?.floor_unit_price && !i.complimentary && Number(i.unit_price) < Number(c.floor_unit_price);
                  return (
                    <tr key={i.id} className="border-t border-line align-top">
                      <td className="p-3"><div className="font-medium">{i.name}</div>{i.description && <div className="text-muted">{i.description}</div>}{i.complimentary && <Badge tone="info">Complimentary</Badge>}{internal && belowFloor && <Badge tone="warn">Below floor</Badge>}</td>
                      <td className="p-3">{PRICING_LABELS[i.pricing_model as keyof typeof PRICING_LABELS]}</td>
                      <td className="p-3 text-right">{Number(i.quantity)} {i.unit_label}</td>
                      <td className="p-3 text-right">{fmtMoney(i.unit_price, q.currency)}{Number(i.discount) > 0 && <div className="text-muted">less {fmtMoney(i.discount, q.currency)}</div>}</td>
                      <td className="p-3 text-right">{fmtMoney(i.line_total, q.currency)}</td>
                      {internal && <td className="p-3 text-right">{c ? fmtMoney(c.internal_cost, q.currency) : "—"}</td>}
                      <td className="p-3">{draft && write && <SmallAction label="Remove" variant="ghost" action={removeQuoteItemAction.bind(null, { id: i.id, quotation_id: q.id })} />}</td>
                    </tr>
                  );
                })}
                {items.length === 0 && <tr><td className="p-3 text-muted" colSpan={7}>No lines yet.</td></tr>}
              </tbody>
            </table>
            <div className="space-y-1 border-t border-line p-3 text-right text-sm">
              <div>Subtotal {fmtMoney(q.subtotal, q.currency)}</div>
              {Number(q.discount_total) > 0 && <div>Discount −{fmtMoney(q.discount_total, q.currency)}</div>}
              {q.tax_percent !== null ? <div>{q.tax_label ?? "Tax"} ({Number(q.tax_percent)}%) {fmtMoney(q.tax_amount, q.currency)}</div> : <div className="text-muted">Taxes not included</div>}
              <div className="font-display text-lg font-semibold">Total {fmtMoney(q.total, q.currency)}</div>
            </div>
          </Card>
          {draft && write && <QuoteItemForm quotationId={q.id} services={services.map((s) => ({ id: s.id, name: s.name, description: s.description, pricing_model: s.pricing_model, unit_label: s.unit_label, list_price: s.list_price }))} />}
          <Card>
            {draft && write ? <QuoteSettingsForm q={q} /> : (
              <div className="space-y-2 text-sm">{q.intro && <p className="whitespace-pre-wrap">{q.intro}</p>}{q.terms && <><p className="font-medium">Terms</p><p className="whitespace-pre-wrap">{q.terms}</p></>}</div>
            )}
          </Card>
        </div>

        <div className="space-y-4">
          {internal && (
            <Card className="space-y-2" data-testid="internal-cost-panel">
              <h2 className="font-display text-base font-semibold">Internal costing</h2>
              <p className="text-xs text-muted">Visible only to people with internal pricing access. Never shown to clients or printed.</p>
              <div className="text-sm">Net revenue {fmtMoney(net, q.currency)}</div>
              <div className="text-sm">Estimated cost {fmtMoney(totalCost, q.currency)}</div>
              <div className={`text-sm font-semibold ${contribution < 0 ? "text-brand-pink" : ""}`}>Contribution {fmtMoney(contribution, q.currency)}{net > 0 && ` (${Math.round((contribution / net) * 100)}%)`}</div>
              {contribution < 0 && <Alert tone="warn">Below break-even. Approval needs an admin and a reason.</Alert>}
              {draft && costs.map((c) => {
                const it = items.find((i) => i.id === c.item_id);
                return <div key={c.item_id} className="border-t border-line pt-2"><p className="text-xs font-medium">{it?.name}</p><ItemCostForm quotationId={q.id} c={c} /></div>;
              })}
            </Card>
          )}
          <Card className="space-y-3">
            <h2 className="font-display text-base font-semibold">Workflow</h2>
            {draft && write && <SmallAction label="Submit for approval" variant="primary" action={submitQuotationAction.bind(null, { id: q.id })} />}
            {q.status === "submitted" && (perms.has("quotes.approve") ? <DecisionForm kind="quote" id={q.id} allowOverride /> : <p className="text-sm text-muted">Waiting for an authorised approver.</p>)}
            {q.status === "submitted" && write && <SmallAction label="Withdraw to draft" variant="ghost" action={withdrawQuotationAction.bind(null, { id: q.id })} />}
            {q.status === "approved" && write && (
              <>
                <p className="text-sm text-muted">Download the PDF and share it with the client yourself. NEXORA does not send messages without the approval gate (coming in the communications phase).</p>
                <SmallAction label="Mark as sent to client" action={markQuotationSentAction.bind(null, { id: q.id })} />
              </>
            )}
            {["approved", "sent"].includes(q.status) && write && (
              <>
                <AcceptForm id={q.id} />
                <SmallAction label="Client declined" variant="danger" confirm="Mark this quotation as declined?" action={declineQuotationAction.bind(null, { id: q.id })} />
              </>
            )}
            {q.status === "accepted" && write && (clientId ? <Link className="text-sm underline" href={`/clients/${clientId}`}>Open client</Link> : <ConvertButton quotationId={q.id} />)}
            {write && !["draft", "submitted", "accepted", "superseded"].includes(q.status) && <NewVersionButton id={q.id} />}
          </Card>
        </div>
      </div>
    </>
  );
}
