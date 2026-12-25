import "server-only";
import { serverEnv, type ServerEnv } from "@/lib/server-env";
import type { Prompt } from "./tasks";

export type Provider = "ollama" | "claude";
export type ProviderResult =
  | { ok: true; raw: unknown; model: string; inputTokens: number | null; outputTokens: number | null }
  | { ok: false; error: string };

export const OLLAMA_REQUIRED = ["OLLAMA_BASE_URL", "OLLAMA_MODEL"] as const satisfies readonly (keyof ServerEnv)[];
export const CLAUDE_REQUIRED = ["ANTHROPIC_API_KEY", "ANTHROPIC_MODEL"] as const satisfies readonly (keyof ServerEnv)[];

const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";

async function readError(res: Response) {
  const text = await res.text().catch(() => "");
  return `${res.status} ${text.slice(0, 300)}`.trim();
}

/** Ollama /api/chat with stream off and a JSON schema in `format` (structured output). */
export async function callOllama(p: Prompt, schema: object, fetchImpl: typeof fetch = fetch, env: ServerEnv = serverEnv()): Promise<ProviderResult> {
  const base = env.OLLAMA_BASE_URL!.replace(/\/+$/, "");
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${env.OLLAMA_API_KEY}`; // for an authenticating proxy in front of Ollama
  try {
    const res = await fetchImpl(`${base}/api/chat`, {
      method: "POST", headers, signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
      body: JSON.stringify({
        model: env.OLLAMA_MODEL, stream: false, format: schema, options: { temperature: 0.2 },
        messages: [{ role: "system", content: p.system }, { role: "user", content: p.user }],
      }),
    });
    if (!res.ok) return { ok: false, error: `Ollama: ${await readError(res)}` };
    const j = (await res.json()) as { model?: string; message?: { content?: string }; prompt_eval_count?: number; eval_count?: number };
    if (typeof j.message?.content !== "string") return { ok: false, error: "Ollama returned no message." };
    return { ok: true, raw: j.message.content, model: j.model ?? env.OLLAMA_MODEL!, inputTokens: j.prompt_eval_count ?? null, outputTokens: j.eval_count ?? null };
  } catch (e) {
    return { ok: false, error: `Ollama: ${(e as Error).name === "TimeoutError" ? "timed out" : (e as Error).message}` };
  }
}

/** Claude Messages API; the answer is forced through one tool whose input schema is the task schema. */
export async function callClaude(p: Prompt, schema: object, fetchImpl: typeof fetch = fetch, env: ServerEnv = serverEnv()): Promise<ProviderResult> {
  try {
    const res = await fetchImpl(ANTHROPIC_URL, {
      method: "POST", signal: AbortSignal.timeout(env.AI_TIMEOUT_MS),
      headers: { "Content-Type": "application/json", "x-api-key": env.ANTHROPIC_API_KEY!, "anthropic-version": ANTHROPIC_VERSION },
      body: JSON.stringify({
        model: env.ANTHROPIC_MODEL, max_tokens: 2000, system: p.system,
        messages: [{ role: "user", content: p.user }],
        tools: [{ name: "answer", description: "Return the answer in the required structure.", input_schema: schema }],
        tool_choice: { type: "tool", name: "answer" },
      }),
    });
    if (!res.ok) return { ok: false, error: `Claude: ${await readError(res)}` };
    const j = (await res.json()) as { model?: string; content?: { type: string; name?: string; input?: unknown }[]; usage?: { input_tokens?: number; output_tokens?: number } };
    const block = j.content?.find((c) => c.type === "tool_use" && c.name === "answer");
    if (!block) return { ok: false, error: "Claude returned no structured answer." };
    return { ok: true, raw: block.input, model: j.model ?? env.ANTHROPIC_MODEL!, inputTokens: j.usage?.input_tokens ?? null, outputTokens: j.usage?.output_tokens ?? null };
  } catch (e) {
    return { ok: false, error: `Claude: ${(e as Error).name === "TimeoutError" ? "timed out" : (e as Error).message}` };
  }
}

/** Health check for the settings page: lists installed models and confirms the configured one is present. */
export async function ollamaHealth(fetchImpl: typeof fetch = fetch, env: ServerEnv = serverEnv()): Promise<{ ok: boolean; message: string }> {
  if (!env.OLLAMA_BASE_URL || !env.OLLAMA_MODEL) return { ok: false, message: "Awaiting credentials: OLLAMA_BASE_URL and OLLAMA_MODEL are not set." };
  const headers: Record<string, string> = {};
  if (env.OLLAMA_API_KEY) headers.Authorization = `Bearer ${env.OLLAMA_API_KEY}`;
  try {
    const res = await fetchImpl(`${env.OLLAMA_BASE_URL.replace(/\/+$/, "")}/api/tags`, { headers, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return { ok: false, message: `Ollama answered ${res.status}.` };
    const j = (await res.json()) as { models?: { name: string }[] };
    const names = (j.models ?? []).map((m) => m.name);
    const want = env.OLLAMA_MODEL;
    const present = names.some((n) => n === want || n === `${want}:latest` || n.split(":")[0] === want);
    return present ? { ok: true, message: `Connected. Model ${want} is installed.` } : { ok: false, message: `Connected, but model ${want} is not installed (found: ${names.slice(0, 5).join(", ") || "none"}).` };
  } catch (e) {
    return { ok: false, message: `Could not reach Ollama: ${(e as Error).message}` };
  }
}
