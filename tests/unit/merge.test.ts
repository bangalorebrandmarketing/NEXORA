import { describe, expect, it } from "vitest";
import { mergeValues, renderTemplate, unresolved, type MergeData } from "@/server/clients/merge";
import { itemAnswerSchema } from "@/server/clients/schemas";

const data: MergeData = {
  client: { display_name: "Asha Bakes", legal_name: null, entity_type: "private_limited", billing_address: "MG Road", gstin: null, pan: "ABCDE1234F" },
  signatory: null,
  org: { legal_name: "Bangalore Brand Marketing", brand_name: "Bangalore Brand Marketing", address: null, tax_id_label: null, tax_id: null, email: null, phone: null },
  quotation: { number: "BBM-Q-2026-0001", currency: "INR", total: "47200", subtotal: "40000", tax_label: "GST", tax_percent: "18", tax_amount: "7200", valid_until: null, terms: null,
    items: [{ name: "SMM", quantity: "1", unit_label: "month", unit_price: "40000", line_total: "40000", complimentary: false, pricing_model: "monthly" }] },
};

describe("template merge", () => {
  it("fills known values and leaves missing ones visible", () => {
    const r = renderTemplate("Between {{org.legal_name}} and {{client.legal_name}} ({{client.pan}}). Total {{quotation.total}}. {{quotation.tax}} {{made.up}}", mergeValues(data));
    expect(r.body).toContain("Between Bangalore Brand Marketing and {{client.legal_name}} (ABCDE1234F). Total INR 47,200.00. GST 18%: INR 7,200.00 {{made.up}}");
    expect(r.missing).toEqual(["client.legal_name"]);
    expect(r.unknown).toEqual(["made.up"]);
    expect(unresolved(r.body)).toEqual(["client.legal_name", "made.up"]);
  });
  it("refuses passwords in onboarding answers", () => {
    expect(itemAnswerSchema.safeParse({ id: crypto.randomUUID(), value_text: "Instagram password: abc" }).success).toBe(false);
    expect(itemAnswerSchema.safeParse({ id: crypto.randomUUID(), value_text: "Added you as partner on Meta Business" }).success).toBe(true);
  });
});
