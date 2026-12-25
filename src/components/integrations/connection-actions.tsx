"use client";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { retryEventAction, testConnectionAction, testEventAction, toggleConnectionAction } from "@/app/(app)/settings/integrations/actions";
import { Alert, Button } from "@/components/ui";
import type { ActionResult } from "@/lib/result";

function useRun() {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ tone: "error" | "success"; text: string; preview?: Record<string, unknown> } | null>(null);
  const run = <T,>(fn: () => Promise<ActionResult<T>>, ok: (d: T) => { text: string; preview?: Record<string, unknown> }) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) return setMsg({ tone: "error", text: r.error.message });
      setMsg({ tone: "success", ...ok(r.data) });
      router.refresh();
    });
  return { pending, msg, run };
}

export function ConnectionActions({ id, provider, enabled, canManage, canTest }: { id: string; provider: string; enabled: boolean; canManage: boolean; canTest: boolean }) {
  const { pending, msg, run } = useRun();
  if (!canManage) return null;
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {canTest && (
          <Button variant="secondary" disabled={pending} onClick={() => run(() => testConnectionAction({ provider }), (d) => ({ text: d.detail }))}>
            Test connection
          </Button>
        )}
        {provider !== "google_ads" && (
          <Button variant="secondary" disabled={pending} onClick={() => run(() => testEventAction({ provider }), (d) => ({ text: "Test event ran. Nothing was saved to the CRM.", preview: d.preview }))}>
            Run test event
          </Button>
        )}
        <Button variant="ghost" disabled={pending} onClick={() => run(() => toggleConnectionAction({ id, enabled: !enabled }), () => ({ text: enabled ? "Disabled." : "Enabled." }))}>
          {enabled ? "Disable" : "Enable"}
        </Button>
      </div>
      {msg && (
        <Alert tone={msg.tone}>
          {msg.text}
          {msg.preview && (
            <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 text-xs">
              {Object.entries(msg.preview).map(([k, v]) => (
                <div key={k} className="contents"><dt className="text-muted">{k.replace(/_/g, " ")}</dt><dd>{Array.isArray(v) ? v.join(", ") : String(v ?? "—")}</dd></div>
              ))}
            </dl>
          )}
        </Alert>
      )}
    </div>
  );
}

export function RetryEventButton({ id }: { id: string }) {
  const { pending, msg, run } = useRun();
  return (
    <span>
      <button className="text-xs underline" disabled={pending} onClick={() => run(() => retryEventAction({ id }), (d) => ({ text: d.created ? "Lead created." : "Done." }))}>Retry</button>
      {msg?.tone === "error" && <span className="ml-2 text-xs text-brand-pink">{msg.text}</span>}
    </span>
  );
}
