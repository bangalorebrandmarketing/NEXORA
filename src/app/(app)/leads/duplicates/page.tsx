import { requireStaffPage } from "@/server/auth/session";
import { listOpenDuplicates } from "@/server/crm/leads";
import { Card, Empty, PageHeader } from "@/components/ui";
import { DuplicateActions } from "@/components/crm/duplicate-actions";
import { fmtDateTime, humanize } from "@/lib/format";

export const metadata = { title: "Duplicate review" };

export default async function DuplicatesPage() {
  const ctx = await requireStaffPage("leads.merge");
  const dups = await listOpenDuplicates(ctx);
  return (
    <>
      <PageHeader title="Duplicate review" description="Matches by phone or email. Nothing is merged automatically. A merge keeps both source histories, notes and calls." />
      {dups.length === 0 ? <Empty title="No open duplicate suggestions." /> : (
        <div className="space-y-3">
          {dups.map((d) => (
            <Card key={d.id}>
              <p className="mb-2 text-xs text-muted">Match on {humanize(d.match_reason)} · suggested {fmtDateTime(d.created_at)}</p>
              <div className="grid gap-3 md:grid-cols-2">
                {[d.lead, d.candidate].map((l) => (
                  <div key={l.id} className="rounded border border-line p-3 text-sm">
                    <a href={`/leads/${l.id}`} className="font-medium underline">{l.contact_name || l.company_name || l.email || l.phone_e164}</a>
                    <p className="text-xs text-muted">{[l.company_name, l.phone_e164, l.email].filter(Boolean).join(" · ")}</p>
                    <p className="text-xs">Source: {humanize(l.original_source)} · captured {fmtDateTime(l.captured_at)} · {humanize(l.status)}</p>
                  </div>
                ))}
              </div>
              <DuplicateActions suggestionId={d.id} a={{ id: d.lead.id, label: d.lead.contact_name || d.lead.company_name || "Lead A" }} b={{ id: d.candidate.id, label: d.candidate.contact_name || d.candidate.company_name || "Lead B" }} />
            </Card>
          ))}
        </div>
      )}
    </>
  );
}
