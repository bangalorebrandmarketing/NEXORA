// Netlify Scheduled Function: calls NEXORA's hourly notification job.
// Needs CRON_SECRET in the site's environment variables (the same value the app uses).
// The job itself is idempotent, so a retried or doubled run adds nothing.
const cronNotifications = async () => {
  const base = process.env.APP_BASE_URL || process.env.URL;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error(JSON.stringify({ level: "error", msg: "cron-notifications skipped", reason: "APP_BASE_URL/URL or CRON_SECRET missing" }));
    return new Response("missing configuration", { status: 503 });
  }
  const res = await fetch(new URL("/api/cron/notifications", base), { headers: { Authorization: `Bearer ${secret}` } });
  const body = await res.text();
  if (!res.ok) console.error(JSON.stringify({ level: "error", msg: "cron-notifications failed", status: res.status, body: body.slice(0, 300) }));
  return new Response(body, { status: res.status });
};

export default cronNotifications;

export const config = { schedule: "@hourly" };
