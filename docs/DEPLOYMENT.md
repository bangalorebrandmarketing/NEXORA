# Deployment

Three environments: **local** (tests, no Docker; see [TESTING.md](TESTING.md)), **staging** and **production**. Staging and production are separate Supabase projects with separate keys; staging uses synthetic or anonymised data only.

## 1. Supabase project

1. Create the project in the region closest to Bengaluru that your plan offers.
2. Apply the migrations in filename order (`supabase/migrations/*.sql`), either with the Supabase CLI (`supabase link` then `supabase db push`) or with `psql "$SUPABASE_DB_URL" -v ON_ERROR_STOP=1 -f <file>` for each file. Never run `tests/db/supabase_shim.sql` against a real project.
3. Auth settings:
   - Site URL = `APP_BASE_URL`; add `APP_BASE_URL/auth/confirm` to the redirect allow-list.
   - Turn off open sign-ups. (Even if left on, a sign-up without an invitation gets a deactivated profile and no role.)
   - Configure custom SMTP so invitation and reset emails come from BBM's domain.
4. Storage: the migrations create the private buckets with size and type limits. Nothing is public.
5. First owner: `node scripts/bootstrap-owner.mjs owner@bbm-domain "Full Name"` (needs the URL, service role key and `APP_BASE_URL` in the shell environment). It refuses to run once a super admin exists.

## 2. Application host

Any Node 22+ host that runs `next build` / `next start` works (Netlify, Vercel, a VPS, or a container). Set the variables from `.env.example` in the host's secret store, never in the repository. Required to start: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_BASE_URL`, `APP_ENV`. Everything else is optional and shows as "awaiting credentials" until set.

### Netlify

NEXORA deploys to Netlify as is (checked against Netlify's Next.js docs, Dec 2026: App Router, server actions, route handlers and `proxy.ts` are supported through its OpenNext adapter).

1. Add new site > Import from Git > `bangalorebrandmarketing/NEXORA`, branch `main` once the build PR is merged. `netlify.toml` sets the build command and Node 22.
2. Site configuration > Environment variables: add the variables above. Mark `SUPABASE_SERVICE_ROLE_KEY`, `CRON_SECRET` and every provider secret as secret values, scoped to Functions only. Set `APP_BASE_URL` to the final address (the `*.netlify.app` one until the custom domain is live), then redeploy.
3. Scheduled job: `netlify/functions/cron-notifications.mjs` is a Netlify Scheduled Function that calls the job hourly with `CRON_SECRET`; nothing else to set up.
4. Domain: Domain management > add the custom domain (for example `app.bangalorebrandmarketing.in`) and point its DNS as Netlify shows. Then update `APP_BASE_URL`, the Supabase Site URL and redirect list, and the webhook URLs registered with Meta.
5. Limits to know: Netlify synchronous functions stop after about 60 seconds, which covers every NEXORA request; Netlify Forms are not used.

Serve only over HTTPS. The app sends HSTS, a nonce-based CSP, `X-Frame-Options: DENY` and `nosniff`.

## 3. Scheduled job

Call `GET {APP_BASE_URL}/api/cron/notifications` hourly with header `Authorization: Bearer $CRON_SECRET` (at least 24 random characters). On Vercel use Vercel Schedules (or Cron Jobs); elsewhere any cron or uptime tool that can send a header. The job is idempotent.

## 4. Webhooks to register with providers

| Provider | URL |
|---|---|
| Meta Lead Ads | `{APP_BASE_URL}/api/webhooks/meta` |
| WhatsApp Cloud API | `{APP_BASE_URL}/api/webhooks/whatsapp` |
| BBM website form | `{APP_BASE_URL}/api/public/website-lead` (allowed origins in `WEBSITE_ALLOWED_ORIGINS`) |

Details, scopes and verification are in [INTEGRATIONS.md](INTEGRATIONS.md).

## 5. Monitoring

- Uptime: monitor `{APP_BASE_URL}/api/health` (200 = app and database reachable, 503 = degraded). It reveals no versions or secrets.
- Logs: every server error is one JSON line (`level`, `msg: "server_error"`, path, request id, digest). Every action error carries the same request id the user sees.
- Alerts: set `ERROR_ALERT_WEBHOOK_URL` to an incoming-webhook URL (Slack or an incident tool) to receive a short alert per server error, and use the host's log alerts for spikes.
- Integrations page shows each connector's last event, failures and webhook status.

## 6. Release procedure

1. CI green on the branch (lint, types, unit, database/RLS/security tests, build).
2. Take a database backup (`scripts/backup-db.sh`) and note its file name.
3. Apply new migrations to staging, run the e2e suite against staging, then apply to production.
4. Deploy the app. Check `/api/health`, sign in, open the Integrations page.
5. Complete [RELEASE_CHECKLIST.md](RELEASE_CHECKLIST.md).

Rollback: redeploy the previous app build. Migrations are forward-only; if one must be undone, restore the backup from step 2 into a new project, or write a corrective migration.
