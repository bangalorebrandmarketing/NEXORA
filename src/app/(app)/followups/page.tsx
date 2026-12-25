import { requireStaffPage } from "@/server/auth/session";
import { followupRangeSchema, listFollowups } from "@/server/crm/leads";
import { Card, Empty, PageHeader } from "@/components/ui";
import { FollowupRowActions } from "@/components/crm/lead-actions";
import { fmtDateTime } from "@/lib/format";
import { telHref } from "@/lib/phone";

export const metadata = { title: "Follow-up calendar" };
const RANGES = [["today", "Today"], ["week", "Next 7 days"], ["month", "Next 31 days"], ["overdue", "Overdue"], ["upcoming", "All upcoming"], ["completed", "Completed"]] as const;

export default async function FollowupsPage({ searchParams }: { searchParams: Promise<{ range?: string; who?: string }> }) {
  const ctx = await requireStaffPage("calls.write");
  const sp = await searchParams;
  const range = followupRangeSchema.catch("today").parse(sp.range);
  const mine = sp.who !== "team";
  const items = await listFollowups(ctx, range, { mine });
  const byDay = new Map<string, typeof items>();
  for (const f of items) {
    const day = new Intl.DateTimeFormat("en-IN", { weekday: "long", day: "numeric", month: "short", timeZone: "Asia/Kolkata" }).format(new Date(range === "completed" ? f.completed_at! : f.due_at));
    byDay.set(day, [...(byDay.get(day) ?? []), f]);
  }
  const link = (r: string, w = sp.who) => `?range=${r}${w ? `&who=${w}` : ""}`;
  return (
    <>
      <PageHeader title="Follow-up calendar" description="Built from saved follow-up dates (India time). Reminders are sent by the scheduled notification job." />
      <div className="mb-4 flex flex-wrap gap-2 text-sm">
        {RANGES.map(([k, l]) => <a key={k} href={link(k)} className={`rounded-full border px-3 py-1 ${range === k ? "border-ink bg-ink text-white" : "border-line bg-white"}`}>{l}</a>)}
        <span className="mx-2 text-line">|</span>
        <a href={`?range=${range}`} className={mine ? "font-semibold underline" : "underline"}>Mine</a>
        <a href={`?range=${range}&who=team`} className={!mine ? "font-semibold underline" : "underline"}>Everyone I can see</a>
      </div>
      {items.length === 0 ? <Empty title="Nothing here." /> : (
        <div className="space-y-4">
          {[...byDay.entries()].map(([day, list]) => (
            <Card key={day}>
              <h2 className="mb-2 font-display text-lg font-semibold">{day}</h2>
              <ul className="divide-y divide-line text-sm">
                {list.map((f) => (
                  <li key={f.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                    <div>
                      <p className={f.status === "open" && new Date(f.due_at) < new Date() ? "font-medium text-brand-pink" : "font-medium"}>
                        {fmtDateTime(f.due_at)} · {f.kind}
                      </p>
                      {f.leads && <a className="underline" href={`/leads/${f.leads.id}`}>{f.leads.contact_name || f.leads.company_name || "Lead"}</a>}
                      {f.note && <p className="text-xs">{f.note}</p>}
                      {f.outcome_note && <p className="text-xs text-muted">Outcome: {f.outcome_note}</p>}
                    </div>
                    <div className="flex items-center gap-3">
                      {f.leads?.phone_e164 && f.status === "open" && <a href={telHref(f.leads.phone_e164)} className="text-sm underline">Call</a>}
                      {f.status === "open" && <FollowupRowActions id={f.id} path="/followups" />}
                    </div>
                  </li>
                ))}
              </ul>
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
