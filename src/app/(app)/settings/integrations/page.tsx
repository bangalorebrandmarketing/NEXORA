import Link from "next/link";
import { requireStaffPage } from "@/server/auth/session";
import { listConnections, recentEvents } from "@/server/integrations/manage";
import { Badge, Card, Empty, PageHeader } from "@/components/ui";
import { ConnectionActions, RetryEventButton } from "@/components/integrations/connection-actions";
import { fmtDateTime } from "@/lib/format";
import type { HealthState } from "@/server/integrations/status";

export const metadata = { title: "Integrations" };

const STATE: Record<HealthState, { label: string; tone: "neutral" | "good" | "warn" | "bad" | "info" }> = {
  awaiting_credentials: { label: "Awaiting credentials", tone: "warn" },
  configured_unverified: { label: "Credentials set, not verified", tone: "info" },
  verified: { label: "Verified", tone: "good" },
  error: { label: "Error", tone: "bad" },
  disabled: { label: "Disabled", tone: "neutral" },
  not_built: { label: "Not built yet", tone: "neutral" },
};
const PROVIDER_LABEL: Record<string, string> = { meta_lead_ads: "Meta Lead Ads", whatsapp: "WhatsApp", website_form: "Website", google_ads: "Google Ads" };

export default async function IntegrationsPage() {
  const ctx = await requireStaffPage("integrations.read");
  const [connections, events] = await Promise.all([listConnections(ctx), recentEvents(ctx)]);
  const canManage = ctx.user.permissions.has("integrations.manage");
  return (
    <>
      <PageHeader
        title="Integrations"
        description="Credentials live only in server environment variables, never in the browser or the database. A connection shows Verified only after a successful live test or a real event."
      />
      <div className="grid gap-4 lg:grid-cols-2">
        {connections.map((c) => (
          <Card key={c.id} className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <h2 className="font-display text-lg font-semibold">{c.display_name}</h2>
              <Badge tone={STATE[c.state].tone}>{STATE[c.state].label}</Badge>
            </div>
            <p className="text-sm text-muted">{c.note}</p>
            {c.missing.length > 0 && (
              <div className="text-sm">
                <p className="font-medium">Missing on the server:</p>
                <ul className="mt-1 flex flex-wrap gap-1">{c.missing.map((m) => <li key={m}><code className="rounded bg-blush px-1.5 py-0.5 text-xs">{m}</code></li>)}</ul>
              </div>
            )}
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              {c.webhookUrl && (<><dt className="text-muted">Endpoint</dt><dd className="break-all"><code className="text-xs">{c.webhookUrl}</code></dd></>)}
              <dt className="text-muted">Last verified</dt><dd>{fmtDateTime(c.last_verified_at)}</dd>
              <dt className="text-muted">Last event</dt><dd>{fmtDateTime(c.last_event_at)}</dd>
              {c.token_expires_at && (<><dt className="text-muted">Token expires</dt><dd>{fmtDateTime(c.token_expires_at)}</dd></>)}
              {c.last_error && (<><dt className="text-muted">Last error</dt><dd className="text-brand-pink">{c.last_error} <span className="text-muted">({fmtDateTime(c.last_error_at)})</span></dd></>)}
            </dl>
            <ConnectionActions id={c.id} provider={c.provider} enabled={c.enabled} canManage={canManage}
              canTest={c.missing.length === 0 && c.provider !== "google_ads"} />
          </Card>
        ))}
      </div>

      <h2 className="mt-8 mb-2 font-display text-lg font-semibold">Recent events</h2>
      <Card className="overflow-x-auto p-0">
        {events.length === 0 ? <div className="p-4"><Empty title="No events yet">Events appear here as soon as a provider sends one.</Empty></div> : (
          <table className="w-full text-sm">
            <thead className="bg-blush text-left text-xs uppercase text-muted"><tr><th className="p-2">Received</th><th className="p-2">Source</th><th className="p-2">Type</th><th className="p-2">Status</th><th className="p-2">Detail</th></tr></thead>
            <tbody className="divide-y divide-line">{events.map((e) => (
              <tr key={e.id}>
                <td className="p-2 whitespace-nowrap">{fmtDateTime(e.received_at)}</td>
                <td className="p-2">{PROVIDER_LABEL[e.provider]}{e.test_mode && <span className="ml-1"><Badge>Test</Badge></span>}</td>
                <td className="p-2">{e.event_type}</td>
                <td className="p-2"><Badge tone={e.status === "processed" ? "good" : e.status === "failed" ? "bad" : e.status === "needs_review" ? "warn" : "neutral"}>{e.status.replace("_", " ")}</Badge>{e.attempts > 1 && <span className="ml-1 text-xs text-muted">×{e.attempts}</span>}</td>
                <td className="p-2">
                  {e.lead_id && <Link className="underline" href={`/leads/${e.lead_id}`}>Open lead</Link>}
                  {e.error && <span className="text-xs text-brand-pink">{e.error}</span>}
                  {e.status === "failed" && e.provider === "meta_lead_ads" && canManage && <span className="ml-2"><RetryEventButton id={e.id} /></span>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        )}
      </Card>
    </>
  );
}
