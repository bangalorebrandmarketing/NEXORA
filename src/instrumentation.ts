import type { Instrumentation } from "next";

/**
 * Server error reporting. Every uncaught server error is written as one structured JSON log line
 * (path without query string, request id, digest; never headers, cookies or bodies). If
 * ERROR_ALERT_WEBHOOK_URL is set, a short alert is also POSTed there as JSON { text, ... }
 * (the shape Slack and most chat/incident tools accept for incoming webhooks).
 */
export const onRequestError: Instrumentation.onRequestError = async (err, request, context) => {
  const e = err as { message?: string; digest?: string };
  const path = request.path.split("?")[0];
  const requestId = (request.headers["x-request-id"] as string | undefined) ?? null;
  const line = {
    level: "error", msg: "server_error", path, method: request.method, requestId, digest: e.digest ?? null,
    route: context.routePath, routeType: context.routeType, error: (e.message ?? String(err)).slice(0, 500), time: new Date().toISOString(),
  };
  console.error(JSON.stringify(line));
  const url = process.env.ERROR_ALERT_WEBHOOK_URL;
  if (!url) return;
  try {
    await fetch(url, {
      method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(3000),
      body: JSON.stringify({ text: `NEXORA ${process.env.APP_ENV ?? ""} server error on ${line.method} ${path} (request ${requestId ?? "?"}, digest ${line.digest ?? "?"})`, ...line }),
    });
  } catch { /* alerting must never break the request */ }
};
