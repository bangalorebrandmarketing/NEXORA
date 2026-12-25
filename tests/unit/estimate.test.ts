import { describe, expect, it } from "vitest";
import { estimateTotals, lineAmount, priceFromHours } from "@/lib/estimate";
import { saveLinesSchema } from "@/server/estimator/schemas";

const L = (quantity: number, hours: number, price: number, billing: "one_time" | "monthly" = "one_time", complimentary = false) =>
  ({ quantity, hours_per_unit: hours, price_per_unit: price, billing, complimentary });

describe("estimate arithmetic", () => {
  it("splits one-time and monthly, applies the reduction to one-time only, and taxes both at the given rate", () => {
    const t = estimateTotals([L(1, 16, 12000), L(5, 5, 3500), L(12, 1.5, 800, "monthly"), L(1, 2, 1500, "one_time", true)], 4500, 18);
    expect(t.oneTime).toEqual({ hours: 43, subtotal: 29500, adjustment: 4500, net: 25000, tax: 4500, total: 29500 });
    expect(t.monthly).toEqual({ hours: 18, subtotal: 9600, tax: 1728, total: 11328 });
  });
  it("a complimentary line keeps its hours but costs nothing; the reduction cannot go below zero", () => {
    expect(lineAmount(L(2, 3, 1000, "one_time", true))).toBe(0);
    const t = estimateTotals([L(1, 3, 2000)], 5000, null);
    expect(t.oneTime.net).toBe(0);
    expect(t.oneTime.tax).toBe(0);
    expect(t.oneTime.adjustment).toBe(2000);
  });
  it("prices custom add-ons from hours at the standard rate", () => {
    expect(priceFromHours(2.5, 750)).toBe(1875);
  });
  it("rejects negative quantities and unknown billing in saved lines", () => {
    const base = { block_id: crypto.randomUUID(), block_title: "Website", kind: "driver", label: "Pages", quantity: 5, hours_per_unit: 5, price_per_unit: 3500, billing: "one_time" };
    expect(saveLinesSchema.safeParse({ id: crypto.randomUUID(), lines: [base] }).success).toBe(true);
    expect(saveLinesSchema.safeParse({ id: crypto.randomUUID(), lines: [{ ...base, quantity: -1 }] }).success).toBe(false);
    expect(saveLinesSchema.safeParse({ id: crypto.randomUUID(), lines: [{ ...base, billing: "weekly" }] }).success).toBe(false);
  });
});
