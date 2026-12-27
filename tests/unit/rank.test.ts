import { describe, expect, it } from "vitest";
import { compareRanked, dedupeRanked, detectSourceColumns, findHeaderRow, isKarnataka, parseMoney, rankPriority, rankRow, type SourceKey } from "@/lib/import/rank";

const row = (o: Partial<Record<SourceKey, string>>, label = "f.csv") => rankRow((k) => o[k] ?? "", label);

describe("bulk ranking", () => {
  it("reads rupee amounts in lakh, crore and plain numbers", () => {
    expect(parseMoney("₹12.5 Cr")).toBe(125_000_000);
    expect(parseMoney("Rs 50 lakh")).toBe(5_000_000);
    expect(parseMoney("10,00,000")).toBe(1_000_000);
    expect(parseMoney("")).toBeNull();
  });
  it("lets a filled state decide Karnataka; city or PIN only when state is blank", () => {
    expect(isKarnataka({ state: "Karnataka" })).toBe(true);
    expect(isKarnataka({ state: "Tamil Nadu", address: "Bangalore 560001" })).toBe(false);
    expect(isKarnataka({ city: "Mysuru" })).toBe(true);
    expect(isKarnataka({ pincode: "560034" })).toBe(true);
  });
  it("puts Karnataka first, then 10 lakh and above, then other states the same way", () => {
    expect(rankPriority(true, 1_000_000)).toBe(1);
    expect(rankPriority(true, 999_999)).toBe(2);
    expect(rankPriority(true, null)).toBe(2);
    expect(rankPriority(false, 50_000_000)).toBe(3);
    expect(rankPriority(false, null)).toBe(4);
  });
  it("orders by priority, then biggest capital, and keeps the best copy of a repeat", () => {
    const rows = [
      row({ company_name: "Small KA", state: "Karnataka", paid_up: "5 lakh", phone: "9000000001" }),
      row({ company_name: "Big TN", state: "Tamil Nadu", paid_up: "50 Cr", phone: "9000000002" }),
      row({ company_name: "Mid KA", state: "Karnataka", paid_up: "20 lakh", phone: "9000000003" }),
      row({ company_name: "Huge KA", state: "Karnataka", paid_up: "5 Cr", phone: "9000000004" }),
      row({ company_name: "Huge KA again", state: "Karnataka", paid_up: "5 Cr", phone: "+91 90000 00004" }),
      row({ contact_name: "", company_name: "", phone: "", email: "" }),
    ].filter((r) => r !== null);
    expect(rows).toHaveLength(5);
    rows.sort(compareRanked);
    const d = dedupeRanked(rows);
    expect(d.duplicates).toBe(1);
    expect(d.rows.map((r) => r.cells[1])).toEqual(["Huge KA", "Mid KA", "Small KA", "Big TN"]);
    expect(d.rows[0].cells[9]).toBe("karnataka,capital 5.0 Cr");
    expect(d.rows[0].cells[10]).toBe("1");
  });
  it("finds columns and skips title rows above the header", () => {
    const m = [["Company master list 2026"], [], ["Company Name", "Mobile No", "State", "Paid Up Capital (Rs)", "Authorised Capital"], ["A", "1", "KA", "1", "2"]];
    const h = findHeaderRow(m);
    expect(h).toBe(2);
    const cols = detectSourceColumns(m[h] as string[]);
    expect(cols).toMatchObject({ company_name: "Company Name", phone: "Mobile No", state: "State", paid_up: "Paid Up Capital (Rs)", authorised: "Authorised Capital" });
  });
});
