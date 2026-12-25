import { describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { renderBrdPdf, renderInvoicePdf, renderQuotationPdf } from "@/server/pdf/documents";

const org = { brand_name: "Bangalore Brand Marketing", legal_name: "Bangalore Brand Marketing", tagline: "Create • Promote • Grow", phone: "+91 81230 31118", email: "x@example.com", website: null, address: null, tax_id_label: null, tax_id: null };

describe("letterhead PDFs", () => {
  it("renders a multi-page quotation with page numbers", async () => {
    const items = Array.from({ length: 40 }, (_, i) => ({ name: `Service ${i}`, description: "Monthly content with a long description that wraps onto more than one line in the table cell", pricing_model: "monthly", quantity: 1, unit_label: "month", unit_price: 40000, discount: 0, complimentary: i === 0, line_total: i === 0 ? 0 : 40000 }));
    const bytes = await renderQuotationPdf(org, {
      number: "BBM-Q-2026-0001", version: 1, status: "approved", currency: "INR", valid_until: "2027-01-31", created_at: "2026-12-25T00:00:00Z", approved_at: "2026-12-25T00:00:00Z",
      intro: "Thank you", terms: "As agreed", tax_label: null, tax_percent: null, subtotal: 1560000, discount_total: 0, tax_amount: 0, total: 1560000,
      client: { contact_name: "Asha", company_name: "Meera Silks", email: null, phone_e164: null }, title: "Social media retainer", items,
    });
    if (process.env.PDF_OUT) (await import("node:fs")).writeFileSync(process.env.PDF_OUT, bytes);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getPageCount()).toBeGreaterThan(1);
    expect(pdf.getTitle()).toContain("BBM-Q-2026-0001");
  });
  it("renders a BRD", async () => {
    const bytes = await renderBrdPdf(org, { title: "Retainer", client: "Meera Silks", version: 2, status: "approved", decided_at: null, created_at: "2026-12-25T00:00:00Z",
      content: { objectives: "Grow", scope: "12 posts", deliverables: [{ item: "Posts", quantity: "12/month", acceptance: "Client approves" }] } as never });
    expect((await PDFDocument.load(bytes)).getPageCount()).toBe(1);
  });
  it("renders an issued tax invoice from the frozen billing snapshot", async () => {
    const bytes = await renderInvoicePdf(org, {
      number: "BBM/26-27/0001", status: "partially_paid", currency: "INR", issue_date: "2026-12-01", due_date: "2026-12-15", po_number: "PO-7", place_of_supply: "Karnataka",
      payment_terms: "Due in 14 days", notes: null, subtotal: 40000, tax_total: 7200, total: 47200, amount_paid: 10000, credited: 0, balance: 37200,
      billing_snapshot: { seller: { legal_name: "BBM", address: "Bengaluru", tax_id_label: "GSTIN", tax_id: "29ABCDE1234F1Z5", email: null, phone: null, payment_instructions: "UPI: bbm@bank" },
        buyer: { legal_name: "Asha Bakes Pvt Ltd", billing_address: "12 MG Road", gstin: null, pan: null } },
      client_name: "Asha Bakes Pvt Ltd", items: [{ description: "SMM (01 Dec 2026 – 31 Dec 2026)", sac_code: null, quantity: 1, unit_price: 40000, amount: 40000 }],
      taxes: [{ name: "Rate as advised", rate: 18, amount: 7200 }],
    });
    if (process.env.PDF_OUT) (await import("node:fs")).writeFileSync(process.env.PDF_OUT.replace(/\.pdf$/, "-invoice.pdf"), bytes);
    const pdf = await PDFDocument.load(bytes);
    expect(pdf.getTitle()).toContain("BBM/26-27/0001");
  });
});
