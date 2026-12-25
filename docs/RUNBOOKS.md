# Operator runbooks

Each runbook says what to check first, what to do, and how to confirm it worked. Record incidents (what, when, who, impact, fix) in BBM's incident log.

## Backups

| What | How | Frequency (recommended) |
|---|---|---|
| Database | `SUPABASE_DB_URL=... scripts/backup-db.sh` → `nexora-db-<time>.dump` + `.sha256` (schemas public, app, auth, storage) | Daily, plus before every release |
| Storage files | `node scripts/backup-storage.mjs` → `storage-<time>/<bucket>/...` + `manifest.json` with SHA-256 | Daily or weekly, by volume |
| Provider backups | Whatever the Supabase plan includes (check the dashboard). Ours are independent copies, not a replacement | — |

Keep copies encrypted and off-site (not on the same account as production), retain at least 30 daily copies or as BBM decides, and never keep backups in Google Drive personal folders.

## Restore test (monthly, and after any schema change)

1. `RESTORE_DB_URL=<admin URL of a non-production server> scripts/restore-check.sh nexora-db-<time>.dump [source_db_url]`
2. It verifies the checksum, restores into a scratch database, checks every public table still has RLS, compares row counts with the source when given, then drops the scratch database.
3. Note the date and result in the incident log. Tested locally on 25 Dec 2026 (84 tables, counts matched). Storage backup is untested against a hosted project.

## Full restore (disaster)

1. Create a new Supabase project (do not overwrite the damaged one until data is safe).
2. `pg_restore --no-owner --dbname=<new project URL> nexora-db-<time>.dump` (drop the empty `public` schema first, as the restore-check script does).
3. Re-upload Storage files bucket by bucket from the storage backup (paths are preserved).
4. Point the app's `NEXT_PUBLIC_SUPABASE_URL`, anon key and service role key at the new project, redeploy, and update provider webhook URLs if the app URL changed.
5. Confirm: `/api/health` is 200, a user can sign in, a recent invoice and its PDF open, the Integrations page shows events arriving.

## App is down or slow

1. `/api/health`: 503 with `database: unreachable` → Supabase status page and project dashboard; 200 → the app host.
2. Host logs: search for `"msg":"server_error"`; the `requestId` matches what the user saw on screen.
3. Roll back to the previous build if a release caused it.

## Webhooks failing (Meta, WhatsApp, website)

1. Settings, Integrations: last event, failures, webhook ledger entries with errors.
2. Signature failures → the app secret changed; update `META_APP_SECRET`. Verify-token failures → `META_WEBHOOK_VERIFY_TOKEN` differs from the value in Meta's dashboard.
3. Meta retries for about 36 hours; once fixed, retried deliveries are processed and duplicates are ignored by provider id.

## Emails or WhatsApp messages not sending

1. The draft shows the last error and the attempt log. "Awaiting credentials" → the Gmail or WhatsApp variables are missing.
2. Gmail `invalid_grant` → the refresh token was revoked or expired; generate a new one for the BBM mailbox with only the `gmail.send` scope.
3. WhatsApp "outside the 24-hour window" → only an approved template may be sent; templates are not set up yet.
4. Never resend by copying content into another tool; fix the cause and press Send again on the approved draft.

## Someone is locked out

- Wrong password: "Forgot password" on the sign-in page. Too many attempts: wait 5 minutes.
- Left BBM: Settings, Users → deactivate the profile (sessions stop working on the next request) and revoke their role. Rotate any secrets they knew (see SECURITY.md).
- Last super admin unavailable: a database owner can grant `super_admin` with SQL on the project; record it in the audit log notes and incident log.

## Suspected data breach

1. Contain: rotate the Supabase service role key and JWT secret (signs everyone out), rotate provider secrets, deactivate affected accounts.
2. Preserve evidence: export `audit_logs` and host logs for the period before anything is cleaned.
3. Assess what data and whose; involve BBM's legal adviser about obligations under India's DPDP Act and client contracts, including any notification duties and deadlines.
4. Fix the cause, then restore normal access.

## Notification job not running

`/api/cron/notifications` answers 503 → `CRON_SECRET` not set on the host; 401 → the scheduler sends a different secret. "Check now" on the Notifications page runs the same job manually.
