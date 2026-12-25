// Fills {{placeholders}} in BBM's template text from stored, verified records only.
// Anything without a value is left as {{placeholder}} so the agreement cannot be
// approved until a person fills it in. Nothing is guessed or generated.

export interface MergeData {
  client: { display_name: string; legal_name: string | null; entity_type: string | null; billing_address: string | null; gstin: string | null; pan: string | null };
  signatory: { full_name: string; designation: string | null } | null;
  org: { legal_name: string; brand_name: string; address: string | null; tax_id_label: string | null; tax_id: string | null; email: string | null; phone: string | null };
  quotation: { number: string | null; currency: string; total: string; subtotal: string; tax_label: string | null; tax_percent: string | null; tax_amount: string; valid_until: string | null; terms: string | null;
    items: { name: string; quantity: string | number; unit_label: string | null; unit_price: string | number; line_total: string | number; complimentary: boolean; pricing_model: string }[] };
}

const money = (v: string | number, cur: string) => `${cur} ${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export const PLACEHOLDERS: [string, string][] = [
  ["client.display_name", "Client name as known"], ["client.legal_name", "Client legal name"], ["client.entity_type", "Client entity type"],
  ["client.billing_address", "Client billing address"], ["client.gstin", "Client GSTIN"], ["client.pan", "Client PAN"],
  ["signatory.name", "Client signatory name"], ["signatory.designation", "Client signatory designation"],
  ["org.legal_name", "BBM legal name"], ["org.brand_name", "BBM brand name"], ["org.address", "BBM address"], ["org.tax_id", "BBM tax ID"],
  ["org.email", "BBM email"], ["org.phone", "BBM phone"],
  ["quotation.number", "Accepted quotation number"], ["quotation.total", "Quotation total"], ["quotation.subtotal", "Quotation subtotal"],
  ["quotation.tax", "Tax line (label, % and amount)"], ["quotation.valid_until", "Quotation validity"], ["quotation.terms", "Quotation terms"],
  ["quotation.items", "Services and fees, one per line"],
];

export function mergeValues(d: MergeData): Record<string, string | null> {
  const q = d.quotation;
  return {
    "client.display_name": d.client.display_name,
    "client.legal_name": d.client.legal_name,
    "client.entity_type": d.client.entity_type?.replace(/_/g, " ") ?? null,
    "client.billing_address": d.client.billing_address,
    "client.gstin": d.client.gstin,
    "client.pan": d.client.pan,
    "signatory.name": d.signatory?.full_name ?? null,
    "signatory.designation": d.signatory?.designation ?? null,
    "org.legal_name": d.org.legal_name,
    "org.brand_name": d.org.brand_name,
    "org.address": d.org.address,
    "org.tax_id": d.org.tax_id ? `${d.org.tax_id_label ?? "Tax ID"}: ${d.org.tax_id}` : null,
    "org.email": d.org.email,
    "org.phone": d.org.phone,
    "quotation.number": q.number,
    "quotation.total": money(q.total, q.currency),
    "quotation.subtotal": money(q.subtotal, q.currency),
    "quotation.tax": q.tax_percent !== null ? `${q.tax_label ?? "Tax"} ${Number(q.tax_percent)}%: ${money(q.tax_amount, q.currency)}` : null,
    "quotation.valid_until": q.valid_until,
    "quotation.terms": q.terms,
    "quotation.items": q.items.length
      ? q.items.map((i) => `${i.name}: ${Number(i.quantity)}${i.unit_label ? ` ${i.unit_label}` : ""} × ${i.complimentary ? "complimentary" : money(i.unit_price, q.currency)} = ${money(i.line_total, q.currency)}`).join("\n")
      : null,
  };
}

export function renderTemplate(body: string, values: Record<string, string | null>) {
  const missing = new Set<string>();
  const unknown = new Set<string>();
  const out = body.replace(/\{\{\s*([a-z_.]+)\s*\}\}/g, (m, key: string) => {
    if (!(key in values)) { unknown.add(key); return m; }
    const v = values[key];
    if (v === null || v === undefined || v === "") { missing.add(key); return `{{${key}}}`; }
    return v;
  });
  return { body: out, missing: [...missing], unknown: [...unknown] };
}

export const unresolved = (body: string) => [...new Set([...body.matchAll(/\{\{\s*([^}]*?)\s*\}\}/g)].map((m) => m[1]))];
