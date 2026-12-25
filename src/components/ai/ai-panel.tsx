"use client";
import { useState } from "react";
import * as A from "@/app/(app)/ai/actions";
import { Msg, SmallAction, f, useAction } from "@/components/sales/sales-forms";
import { Badge, Button, Field, Select, Textarea } from "@/components/ui";

type Purpose = "lead_summary" | "email_draft" | "discovery_extract" | "engagement_health";
export interface AiHistoryItem { id: string; purpose: Purpose; provider: string; model: string | null; status: string; error: string | null; output: unknown; review: string; created_at: string }

const LABEL: Record<Purpose, string> = {
  lead_summary: "Summarise and suggest a next step",
  email_draft: "Draft an email",
  discovery_extract: "Extract requirements and actions",
  engagement_health: "Assess delivery health",
};
const TONE: Record<string, "good" | "warn" | "bad" | "neutral" | "info"> = {
  succeeded: "info", failed: "bad", rejected: "bad", awaiting_credentials: "warn", over_budget: "warn", disabled: "neutral",
};

function Output({ purpose, o }: { purpose: Purpose; o: Record<string, unknown> }) {
  const ul = (xs: unknown) => Array.isArray(xs) && xs.length > 0 && <ul className="list-disc pl-5">{(xs as string[]).map((x, i) => <li key={i}>{x}</li>)}</ul>;
  if (purpose === "lead_summary") {
    const n = o.suggested_next_step as { kind: string; reason: string };
    return (<div className="space-y-1 text-sm"><p>{o.summary as string}</p>{ul(o.key_points)}
      <p><b>Suggested next step:</b> {n.kind.replace("_", " ")}. {n.reason}</p>
      {Array.isArray(o.open_questions) && o.open_questions.length > 0 && <><p className="font-medium">Open questions</p>{ul(o.open_questions)}</>}</div>);
  }
  if (purpose === "email_draft") {
    return (<div className="space-y-1 text-sm"><p><b>Subject:</b> {o.subject as string}</p><pre className="whitespace-pre-wrap rounded bg-blush p-2 font-sans">{o.body as string}</pre></div>);
  }
  if (purpose === "discovery_extract") {
    const reqs = o.requirements as { text: string; priority: string }[];
    return (<div className="space-y-1 text-sm"><p className="font-medium">Requirements (to be confirmed with the client)</p>
      <ul className="list-disc pl-5">{reqs.map((r, i) => <li key={i}>{r.text} <Badge>{r.priority}</Badge></li>)}</ul>
      {Array.isArray(o.actions) && o.actions.length > 0 && <><p className="font-medium">Actions</p>{ul(o.actions)}</>}
      {Array.isArray(o.open_questions) && o.open_questions.length > 0 && <><p className="font-medium">Open questions</p>{ul(o.open_questions)}</>}</div>);
  }
  return (<div className="space-y-1 text-sm"><p><b>AI view:</b> {(o.status as string).replaceAll("_", " ")}</p>{ul(o.observations)}
    {Array.isArray(o.suggested_actions) && o.suggested_actions.length > 0 && <><p className="font-medium">Suggested actions</p>{ul(o.suggested_actions)}</>}</div>);
}

export function AiPanel({ purposes, entityId, path, history, claudeAllowed, canDraftEmail }: {
  purposes: Purpose[]; entityId: string; path: string; history: AiHistoryItem[]; claudeAllowed: boolean; canDraftEmail?: boolean;
}) {
  const { pending, error, run } = useAction();
  const [request, setRequest] = useState("");
  const [provider, setProvider] = useState("");
  const go = (purpose: Purpose) => run(() => A.runAiAction({ purpose, entity_id: entityId, request: purpose === "email_draft" ? request : "", provider, path }));
  return (
    <div className="space-y-3" data-testid="ai-panel">
      <p className="text-xs text-muted">AI drafts and suggests only. It cannot change this record, qualify a lead, set prices or send anything. Check every suggestion before you use it.</p>
      {claudeAllowed && (
        <Field label="AI service"><Select value={provider} onChange={(e) => setProvider(e.target.value)} className="w-56">
          <option value="">Default</option><option value="ollama">Ollama (BBM server)</option><option value="claude">Claude (cloud)</option>
        </Select></Field>
      )}
      <div className="flex flex-wrap gap-2">
        {purposes.filter((p) => p !== "email_draft").map((p) => <Button key={p} type="button" variant="secondary" disabled={pending} onClick={() => go(p)}>{pending ? "Working…" : LABEL[p]}</Button>)}
      </div>
      {purposes.includes("email_draft") && (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="What should the email do?" error={f(error, "request")}>
            <Textarea rows={2} className="w-96 max-w-full" value={request} onChange={(e) => setRequest(e.target.value)} placeholder="e.g. Thank them for the call and propose a discovery meeting next week" />
          </Field>
          <Button type="button" variant="secondary" disabled={pending} onClick={() => go("email_draft")}>{LABEL.email_draft}</Button>
        </div>
      )}
      <Msg error={error} />
      {history.length > 0 && (
        <ul className="space-y-3">
          {history.map((h) => (
            <li key={h.id} className="rounded-md border border-line p-3" data-testid="ai-result">
              <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                <Badge tone={TONE[h.status] ?? "neutral"}>{h.status === "succeeded" ? "AI-generated, unverified" : h.status.replaceAll("_", " ")}</Badge>
                <span>{LABEL[h.purpose]}</span><span>· {h.provider}{h.model ? ` ${h.model}` : ""}</span>
                <span>· {new Date(h.created_at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" })}</span>
                {h.review !== "pending" && <Badge>{h.review}</Badge>}
              </div>
              {h.status === "succeeded" && h.output ? <Output purpose={h.purpose} o={h.output as Record<string, unknown>} /> : <p className="text-sm">{h.error}</p>}
              {h.status === "succeeded" && h.review === "pending" && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {h.purpose === "email_draft" && canDraftEmail
                    ? <SmallAction label="Create email draft (needs approval)" action={A.emailFromSuggestionAction.bind(null, { id: h.id })} okMsg="Draft created in Emails & approvals. It still needs approval before sending." />
                    : <SmallAction label="Mark as used" action={A.reviewAiAction.bind(null, { id: h.id, review: "used", path })} />}
                  <SmallAction label="Discard" variant="ghost" action={A.reviewAiAction.bind(null, { id: h.id, review: "discarded", path })} />
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function AiSettingsForm({ s }: { s: { default_provider: string; claude_allowed: boolean; redact_contacts_for_cloud: boolean; claude_monthly_token_budget: number } }) {
  const { pending, error, done, run } = useAction();
  return (
    <form className="space-y-3" onSubmit={(e) => {
      e.preventDefault();
      const fd = new FormData(e.currentTarget);
      run(() => A.saveAiSettingsAction({
        default_provider: fd.get("default_provider"), claude_allowed: fd.get("claude_allowed") === "on",
        redact_contacts_for_cloud: fd.get("redact_contacts_for_cloud") === "on", claude_monthly_token_budget: fd.get("claude_monthly_token_budget"),
      }), undefined, "AI settings saved.");
    }}>
      <Field label="Default AI service"><Select name="default_provider" defaultValue={s.default_provider} className="w-64">
        <option value="ollama">Ollama (BBM&apos;s own server)</option><option value="claude">Claude (cloud)</option><option value="off">Off</option>
      </Select></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="claude_allowed" defaultChecked={s.claude_allowed} /> Allow cloud AI (Claude). Record data leaves BBM&apos;s systems when it is used.</label>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="redact_contacts_for_cloud" defaultChecked={s.redact_contacts_for_cloud} /> Remove email addresses and phone numbers before sending to cloud AI</label>
      <Field label="Claude monthly token budget (0 = no Claude use)" error={f(error, "claude_monthly_token_budget")}>
        <input name="claude_monthly_token_budget" type="number" min={0} defaultValue={s.claude_monthly_token_budget} className="min-h-10 w-48 rounded-md border border-line px-3" />
      </Field>
      <Button disabled={pending}>Save</Button>
      <Msg error={error} done={done} />
    </form>
  );
}

export function TestOllamaButton() {
  const { pending, error, run } = useAction();
  const [msg, setMsg] = useState<{ ok: boolean; message: string } | null>(null);
  return (
    <div className="space-y-1">
      <Button type="button" variant="secondary" disabled={pending} onClick={() => run(() => A.testOllamaAction({}), (d) => setMsg(d))}>Test Ollama connection</Button>
      {msg && <p className={`text-sm ${msg.ok ? "text-green-700" : "text-brand-pink"}`}>{msg.message}</p>}
      <Msg error={error} />
    </div>
  );
}
