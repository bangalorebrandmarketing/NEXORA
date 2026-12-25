# Release checklist

The spec's exit criterion for production is "release checklist signed". Engineering items were checked during the build; BBM's items need a named person and date.

## Engineering (verified in this repository)

- [x] Migrations apply to an empty database (`npm run db:reset:local`; CI)
- [x] RLS on every table, pinned search_path, no anonymous access (`tests/db/security.test.ts`)
- [x] Unit, database, integration and browser tests pass (see BUILD_STATUS.md for the latest run)
- [x] Production build passes; security headers and CSP on every page
- [x] No secrets in the repository; `.env.example` lists names only
- [x] Backup script and restore check run successfully (local database)
- [x] Health endpoint, structured error logs, optional alert webhook
- [x] Every connector without credentials shows "awaiting credentials"; none claims a live connection

## Before go-live (BBM and whoever hosts it)

| Item | Owner | Done (name, date) |
|---|---|---|
| Hosted Supabase project created, migrations applied, Auth settings and SMTP set | | |
| App deployed on HTTPS with all required variables in the host's secret store | | |
| First super admin bootstrapped; team invited with the right roles | | |
| Organisation details: legal name, address, tax registration, bank details, invoice prefix | | |
| Tax rules entered as advised by BBM's accountant | | |
| BBM's agreement/MOU template wording entered and approved | | |
| Email templates written and approved | | |
| Integrations connected and tested (Meta, WhatsApp, website, Gmail, Ollama/Claude as chosen) | | |
| Notification scheduler running with `CRON_SECRET` | | |
| First daily database and Storage backups taken; restore check run on the hosted backup | | |
| Uptime monitor on `/api/health`; error alert webhook set | | |
| Data retention periods decided (DATA_RETENTION.md) | | |
| One real record walked end to end on staging: lead to paid invoice | | |

Signed off by: ______________________  Date: ____________
