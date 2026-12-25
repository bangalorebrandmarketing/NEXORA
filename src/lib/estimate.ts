// Pure estimate arithmetic, shared by the live builder (browser) and tests. The database
// recalculates the stored totals itself (app.recalc_estimate); this mirrors it for the screen.
export type Billing = "one_time" | "monthly";
export interface EstimateLineInput {
  quantity: number; hours_per_unit: number; price_per_unit: number; billing: Billing; complimentary: boolean;
}
export interface EstimateTotals {
  oneTime: { hours: number; subtotal: number; adjustment: number; net: number; tax: number; total: number };
  monthly: { hours: number; subtotal: number; tax: number; total: number };
  taxPercent: number | null;
}
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export const lineHours = (l: EstimateLineInput) => r2(l.quantity * l.hours_per_unit);
export const lineAmount = (l: EstimateLineInput) => (l.complimentary ? 0 : r2(l.quantity * l.price_per_unit));

export function estimateTotals(lines: EstimateLineInput[], adjustment: number, taxPercent: number | null): EstimateTotals {
  const sum = (b: Billing, f: (l: EstimateLineInput) => number) => r2(lines.filter((l) => l.billing === b).reduce((a, l) => a + f(l), 0));
  const pct = taxPercent ?? 0;
  const os = sum("one_time", lineAmount);
  const net = Math.max(r2(os - Math.max(adjustment, 0)), 0);
  const ot = r2((net * pct) / 100);
  const ms = sum("monthly", lineAmount);
  const mt = r2((ms * pct) / 100);
  return {
    oneTime: { hours: sum("one_time", lineHours), subtotal: os, adjustment: r2(os - net), net, tax: ot, total: r2(net + ot) },
    monthly: { hours: sum("monthly", lineHours), subtotal: ms, tax: mt, total: r2(ms + mt) },
    taxPercent,
  };
}

/** Price for a custom add-on from hours at the standard hourly rate (editable afterwards). */
export const priceFromHours = (hours: number, hourlyRate: number) => r2(hours * hourlyRate);
