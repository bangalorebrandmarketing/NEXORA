const TZ = "Asia/Kolkata";
export const fmtDateTime = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: TZ }).format(new Date(iso)) : "—";
export const fmtDate = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeZone: TZ }).format(new Date(iso)) : "—";
/** Value for <input type="datetime-local"> in IST. */
export function toLocalInput(d: Date) {
  const ist = new Date(d.getTime() + 330 * 60_000);
  return ist.toISOString().slice(0, 16);
}
/** Parse a datetime-local value entered in IST into an ISO string. */
export function fromLocalInput(v: string) {
  return v ? new Date(`${v}:00+05:30`).toISOString() : "";
}
export const humanize = (s: string) => s.replace(/_/g, " ");
export const fmtMoney = (v: string | number | null | undefined, currency = "INR") =>
  v === null || v === undefined || v === "" ? "—" : `${currency} ${Number(v).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
