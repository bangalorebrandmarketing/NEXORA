import { requireStaffPage } from "@/server/auth/session";
import { aiOverview } from "@/server/ai/ai";
import { Alert, Badge, Card, PageHeader } from "@/components/ui";
import { AiSettingsForm, TestOllamaButton } from "@/components/ai/ai-panel";
import { fmtDateTime, humanize } from "@/lib/format";

export const metadata = { title: "AI" };

export default async function AiSettingsPage() {
  const ctx = await requireStaffPage("settings.manage");
  const o = await aiOverview(ctx);
  return (
    <>
      <PageHeader title="AI" description="How NEXORA's AI assistant runs. AI only drafts and recommends; people decide and act." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="space-y-3">
          <h2 className="font-display text-lg font-semibold">Connections</h2>
          <p className="text-sm">Ollama (default, self-hosted): {o.ollamaConfigured ? <Badge tone="good">configured · {o.ollamaModel}</Badge> : <Badge tone="warn">awaiting credentials</Badge>}</p>
          <p className="text-sm">Claude (optional, cloud): {o.claudeConfigured ? <Badge tone="good">configured · {o.claudeModel}</Badge> : <Badge tone="warn">awaiting credentials</Badge>}</p>
          <p className="text-xs text-muted">Set OLLAMA_BASE_URL and OLLAMA_MODEL (and ANTHROPIC_API_KEY and ANTHROPIC_MODEL for Claude) on the server. Keep Ollama on a private network or behind an authenticating proxy (OLLAMA_API_KEY).</p>
          <TestOllamaButton />
          <p className="text-sm">Claude tokens used this month: <b>{o.claudeTokensThisMonth.toLocaleString("en-IN")}</b> of {o.settings.claude_monthly_token_budget.toLocaleString("en-IN")}</p>
        </Card>
        <Card className="space-y-3">
          <h2 className="font-display text-lg font-semibold">Policy</h2>
          <AiSettingsForm s={o.settings} />
        </Card>
      </div>
      <Card className="mt-4">
        <h2 className="font-display text-lg font-semibold">Recent AI requests</h2>
        <p className="mb-2 text-xs text-muted">Every request is recorded with who asked, the purpose, provider, model and usage. Inputs are not stored.</p>
        {o.recent.length === 0 ? <Alert tone="info">No AI requests yet.</Alert> : (
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1">When</th><th>Who</th><th>Purpose</th><th>Service</th><th>Status</th><th>Tokens</th><th>Review</th></tr></thead>
            <tbody>{o.recent.map((r) => (
              <tr key={r.id} className="border-t border-line align-top"><td className="py-1">{fmtDateTime(r.created_at)}</td><td>{r.profiles?.full_name ?? ""}</td><td>{humanize(r.purpose)}</td>
                <td>{r.provider}{r.model ? ` · ${r.model}` : ""}</td><td title={r.error ?? ""}>{humanize(r.status)}</td>
                <td>{r.input_tokens != null ? `${r.input_tokens} + ${r.output_tokens ?? 0}` : ""}</td><td>{r.review}</td></tr>
            ))}</tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
