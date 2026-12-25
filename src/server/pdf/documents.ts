import "server-only";
import { LetterheadDoc, inr, MUTED, type OrgProfile } from "./letterhead";
import { BRD_SECTIONS, PRICING_LABELS, type BrdContent } from "@/server/sales/schemas";

const fmtDate = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeZone: "Asia/Kolkata" }).format(new Date(iso)) : "";

export interface QuotePdfData {
  number: string | null; version: number; status: string; currency: string; valid_until: string | null; created_at: string; approved_at: string | null;
  intro: string | null; terms: string | null; tax_label: string | null; tax_percent: string | number | null;
  subtotal: string | number; discount_total: string | number; tax_amount: string | number; total: string | number;
  client: { contact_name: string | null; company_name: string | null; email: string | null; phone_e164: string | null };
  title: string;
  items: { name: string; description: string | null; pricing_model: string; quantity: string | number; unit_label: string | null; unit_price: string | number; discount: string | number; complimentary: boolean; line_total: string | number }[];
}

/** Quotation on the BBM letterhead. Only stored data is printed; nothing is generated or assumed. */
export async function renderQuotationPdf(org: OrgProfile, q: QuotePdfData): Promise<Uint8Array> {
  const draft = !["approved", "sent", "accepted"].includes(q.status);
  const ref = q.number ? `${q.number} (v${q.version})` : `Draft v${q.version}`;
  const client = q.client.company_name ?? q.client.contact_name ?? "Client";
  const doc = await LetterheadDoc.create(org, `${org.brand_name} × ${client} · Quotation ${ref}`, {
    title: `Quotation ${ref} – ${client}`, watermark: draft ? "DRAFT" : undefined,
  });
  doc.title("Quotation", q.title);
  doc.keyValues([
    ["Reference", ref],
    ["Date", fmtDate(q.approved_at ?? q.created_at)],
    ...(q.valid_until ? [["Valid until", fmtDate(q.valid_until)] as [string, string]] : []),
    ["Prepared for", [q.client.contact_name, q.client.company_name].filter(Boolean).join(", ") || client],
    ...(q.client.email ? [["Email", q.client.email] as [string, string]] : []),
    ...(q.client.phone_e164 ? [["Phone", q.client.phone_e164] as [string, string]] : []),
  ]);
  let n = 1;
  if (q.intro) { doc.heading(n++, "Overview"); doc.paragraph(q.intro); }
  doc.heading(n++, "Services and fees");
  doc.table(
    ["Item", "Billing", "Qty", "Rate", "Amount"],
    q.items.map((i) => [
      i.description ? `${i.name}\n${i.description}` : i.name,
      PRICING_LABELS[i.pricing_model as keyof typeof PRICING_LABELS] ?? i.pricing_model,
      `${Number(i.quantity)}${i.unit_label ? ` ${i.unit_label}` : ""}`,
      i.complimentary ? "Complimentary" : inr(i.unit_price, q.currency) + (Number(i.discount) > 0 ? `\nless ${inr(i.discount, q.currency)}` : ""),
      i.complimentary ? inr(0, q.currency) : inr(i.line_total, q.currency),
    ]),
    [{ w: 0.4 }, { w: 0.14 }, { w: 0.1, align: "r" }, { w: 0.18, align: "r" }, { w: 0.18, align: "r" }],
    {
      totals: [
        ["Subtotal", inr(q.subtotal, q.currency)],
        ...(Number(q.discount_total) > 0 ? [["Discount", `- ${inr(q.discount_total, q.currency)}`] as [string, string]] : []),
        ...(q.tax_percent !== null && q.tax_percent !== undefined
          ? [[`${q.tax_label ?? "Tax"} (${Number(q.tax_percent)}%)`, inr(q.tax_amount, q.currency)] as [string, string]]
          : []),
        ["Total", inr(q.total, q.currency), true],
      ],
    },
  );
  if (q.tax_percent === null || q.tax_percent === undefined) {
    doc.paragraph("Taxes are not included in this quotation.", { size: 9, color: MUTED });
  }
  if (q.terms) { doc.heading(n++, "Terms"); doc.paragraph(q.terms); }
  return doc.finish();
}

export async function renderBrdPdf(org: OrgProfile, b: { title: string; client: string; version: number; status: string; content: BrdContent; decided_at: string | null; created_at: string }) {
  const doc = await LetterheadDoc.create(org, `${org.brand_name} × ${b.client} · BRD v${b.version}`, {
    title: `BRD v${b.version} – ${b.client}`, watermark: b.status === "approved" ? undefined : b.status.toUpperCase(),
  });
  doc.title("Business requirements", b.title);
  doc.keyValues([["Client", b.client], ["Version", String(b.version)], ["Status", b.status], ["Date", fmtDate(b.decided_at ?? b.created_at)]]);
  let n = 1;
  for (const [key, label] of BRD_SECTIONS) {
    const v = b.content[key];
    if (key === "signoff" || !v) continue;
    doc.heading(n++, label);
    doc.paragraph(v);
    if (key === "scope" && b.content.deliverables.length) {
      doc.heading(n++, "Deliverables");
      doc.table(["Deliverable", "Quantity", "Acceptance criteria"],
        b.content.deliverables.map((d) => [d.item, d.quantity ?? "", d.acceptance ?? ""]),
        [{ w: 0.4 }, { w: 0.15 }, { w: 0.45 }]);
    }
  }
  if (b.content.signoff) { doc.heading(n++, "Sign-off"); doc.paragraph(b.content.signoff); }
  return doc.finish();
}

/** Agreement on the letterhead. The body is BBM's template text, already filled; printed as written. */
export async function renderAgreementPdf(org: OrgProfile, a: { title: string; number: string | null; status: string; body: string; client: string; sha256: string | null }) {
  const final = ["approved", "sent_for_signature", "signed"].includes(a.status);
  const doc = await LetterheadDoc.create(org, `${org.brand_name} × ${a.client} · ${a.number ?? "Draft"}`, {
    title: `${a.title} – ${a.client}`, watermark: final ? undefined : a.status === "void" ? "VOID" : "DRAFT",
  });
  doc.title(a.title, a.number ?? "Draft for review");
  let n = 1;
  for (const block of a.body.replace(/\r/g, "").split(/\n{2,}/)) {
    const t = block.trim();
    if (!t) continue;
    if (t.startsWith("## ")) {
      const [head, ...rest] = t.split("\n");
      doc.heading(n++, head.slice(3).trim());
      if (rest.length) doc.paragraph(rest.join("\n"));
    } else doc.paragraph(t);
  }
  if (a.sha256) doc.paragraph(`Approved text fingerprint (SHA-256): ${a.sha256}`, { size: 7.5, color: MUTED });
  return doc.finish();
}

export interface InvoicePdfData {
  number: string | null; status: string; currency: string; issue_date: string | null; due_date: string | null; po_number: string | null;
  place_of_supply: string | null; payment_terms: string | null; notes: string | null;
  subtotal: string | number; tax_total: string | number; total: string | number; amount_paid: string | number; credited: string | number; balance: string | number;
  billing_snapshot: {
    seller: { brand_name?: string | null; tagline?: string | null; website?: string | null; legal_name: string | null; address: string | null; tax_id_label: string | null; tax_id: string | null; email: string | null; phone: string | null; payment_instructions: string | null };
    buyer: { legal_name: string | null; billing_address: string | null; gstin: string | null; pan: string | null };
  } | null;
  client_name: string;
  items: { description: string; sac_code: string | null; quantity: string | number; unit_price: string | number; amount: string | number }[];
  taxes: { name: string; rate: string | number; amount: string | number }[];
}

/** Tax invoice on the BBM letterhead, printed only from the frozen billing snapshot and stored lines. */
export async function renderInvoicePdf(org: OrgProfile, i: InvoicePdfData): Promise<Uint8Array> {
  const issued = i.status !== "draft";
  const ref = i.number ?? "Draft";
  const doc = await LetterheadDoc.create(org, `${org.brand_name} × ${i.client_name} · Invoice ${ref}`, {
    title: `Invoice ${ref} – ${i.client_name}`, watermark: !issued ? "DRAFT" : i.status === "void" ? "VOID" : undefined,
  });
  const s = i.billing_snapshot;
  doc.title(i.taxes.length ? "Tax invoice" : "Invoice", ref);
  doc.keyValues([
    ["Invoice no.", ref],
    ...(i.issue_date ? [["Invoice date", fmtDate(i.issue_date)] as [string, string]] : []),
    ...(i.due_date ? [["Due date", fmtDate(i.due_date)] as [string, string]] : []),
    ...(i.po_number ? [["PO number", i.po_number] as [string, string]] : []),
    ...(i.place_of_supply ? [["Place of supply", i.place_of_supply] as [string, string]] : []),
  ]);
  let n = 1;
  doc.heading(n++, "Billed by");
  doc.paragraph([s?.seller.legal_name ?? org.legal_name, s?.seller.address ?? org.address,
    (s?.seller.tax_id ?? org.tax_id) ? `${s?.seller.tax_id_label ?? org.tax_id_label ?? "Tax ID"}: ${s?.seller.tax_id ?? org.tax_id}` : null]
    .filter(Boolean).join("\n"));
  doc.heading(n++, "Billed to");
  doc.paragraph([s?.buyer.legal_name ?? i.client_name, s?.buyer.billing_address, s?.buyer.gstin ? `GSTIN: ${s.buyer.gstin}` : null, s?.buyer.pan ? `PAN: ${s.buyer.pan}` : null]
    .filter(Boolean).join("\n"));
  doc.heading(n++, "Services");
  doc.table(
    ["Description", "SAC", "Qty", "Rate", "Amount"],
    i.items.map((it) => [it.description, it.sac_code ?? "", String(Number(it.quantity)), inr(it.unit_price, i.currency), inr(it.amount, i.currency)]),
    [{ w: 0.46 }, { w: 0.1 }, { w: 0.08, align: "r" }, { w: 0.18, align: "r" }, { w: 0.18, align: "r" }],
    {
      totals: [
        ["Taxable value", inr(i.subtotal, i.currency)],
        ...i.taxes.map((t) => [`${t.name} (${Number(t.rate)}%)`, inr(t.amount, i.currency)] as [string, string]),
        ["Total", inr(i.total, i.currency), true],
        ...(Number(i.credited) > 0 ? [["Credit notes", `- ${inr(i.credited, i.currency)}`] as [string, string]] : []),
        ...(Number(i.amount_paid) > 0 ? [["Received", `- ${inr(i.amount_paid, i.currency)}`] as [string, string]] : []),
        ...(issued ? [["Balance due", inr(i.balance, i.currency), true] as [string, string, boolean]] : []),
      ],
    },
  );
  if (i.payment_terms) { doc.heading(n++, "Payment terms"); doc.paragraph(i.payment_terms); }
  if (s?.seller.payment_instructions) { doc.heading(n++, "How to pay"); doc.paragraph(s.seller.payment_instructions); }
  if (i.notes) { doc.heading(n++, "Notes"); doc.paragraph(i.notes); }
  return doc.finish();
}
