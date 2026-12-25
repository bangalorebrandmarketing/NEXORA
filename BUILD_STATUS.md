# NEXORA build status

Master requirements: *NEXORA Complete Claude Implementation Instructions v1.2* (25 Dec 2026).
Plan: [docs/IMPLEMENTATION_PLAN.md](docs/IMPLEMENTATION_PLAN.md). Testing: [docs/TESTING.md](docs/TESTING.md).

Last updated: 25 Dec 2026.

## Summary

| Phase | Scope | State | Tested |
|---|---|---|---|
| 0 | Setup: Next.js 16, Supabase, Tailwind 4, Zod, test harness | Done | Build, lint, typecheck |
| 1 | Foundation: auth, roles, permissions, RLS, audit, users, settings | Done | DB, integration, e2e |
| 2 | CRM: leads, calls, follow-ups, human qualification, import, duplicates, merge | Done | Unit, DB, integration, e2e |
| 3 | Integrations: Meta, WhatsApp, website forms, Google | Done in test mode; awaiting credentials (Google Ads sync not built, see below) | Unit, DB, integration, e2e |
| 4 | Sales: opportunities, discovery, research, BRD, services catalogue, quotations, letterhead PDFs | Done (PDFs generated on request; stored copies wait for hosted Storage) | Unit, DB, e2e |
| 5 | Clients, onboarding, agreements and signatures | Done with manual signing (eSign provider not chosen yet; file uploads wait for hosted Storage) | Unit, DB, e2e |
| 6 | Engagements: one-time projects and retainers (monthly cycles) | Done (delivery tasks and timesheets come in Phase 7; invoices in Phase 8) | DB, e2e |
| 7 | Delivery and manpower: tasks, timesheets, internal cost | Done (attendance import not built: no attendance source chosen) | DB, e2e |
| 8 | Finance and communications: invoices, payments, expenses, approved email/WhatsApp, notifications | Done; Gmail and WhatsApp sending awaiting credentials; tax rules wait for BBM's accountant | Unit, DB, e2e |
| 9 | AI assistant (drafts only), referrals, reports, installable mobile app | Done; Ollama and Claude awaiting credentials; push notifications and Android APK not built | Unit, DB, e2e |
| 10 | Production readiness: security headers, security gates, backup/restore, monitoring, CI, docs | Done in this repository; hosted deployment and the release sign-off are BBM's (see RELEASE_CHECKLIST) | DB, e2e, restore test |

## Latest test run (25 Dec 2026, local stack)

| Suite | Result |
|---|---|
| Unit (`npm run test:unit`) | Pass |
| Database / RLS (`npm run test:db`) | Pass |
| Integration through PostgREST (`npm run test:integration`) | Pass |
| Vitest total | 21 files, 115 tests passed |
| End-to-end, Chromium (`npm run test:e2e`) | 15 of 15 passed (desktop + mobile viewport), with the production CSP on |
| Backup and restore (`scripts/backup-db.sh`, `scripts/restore-check.sh`) | Pass: 84 tables restored, RLS intact, row counts match |
| `npm run build` | Pass (60 routes) |
| `npm run lint`, `npm run typecheck` | Clean |

## Completed

**Phase 1 – Foundation**
- Email/password sign-in, password reset, set-password, sign-out. Sign-in is rate-limited per IP (20/5 min) and per email (8/5 min); failures show one generic message.
- Invitation-only accounts: a new auth user with no open invitation gets a deactivated profile and no role.
- Seven roles and a role–permission matrix table; every page and server action checks permissions; RLS is deny-by-default on every table.
- Guards: users cannot change their own status, type, client or email; only a super admin grants super admin; the last super admin cannot be removed.
- Append-only audit log (update/delete/truncate revoked) with request IDs carried from the browser request into Postgres.
- Admin screens: users (invite, deactivate, revoke sessions, roles), role matrix, lead sources, audit log.
- Ten private Storage buckets, client-scoped paths, versioned documents with immutable versions.

**Phase 2 – CRM**
- Lead capture with phone normalisation (default India), source attribution and immutable original source.
- Lead inbox with filters, lead detail with timeline, call logging with outcome rules (connected needs notes; retry needs date and note; callback needs date), idempotent call saves.
- Follow-up calendar (today, overdue, next 7 days) with complete and reschedule.
- **Human-only qualification**: a lead becomes qualified only through an approved qualification review that meets all seven criteria. Calls, imports and direct updates cannot qualify. Reopen clears qualification.
- Duplicate suggestions on phone/email, dismiss, and merge (moves history, snapshots and archives the merged lead).
- CSV/XLSX import: upload, column mapping, validation preview, per-row skip, commit, error report download; formula injection neutralised; 5 MB / 5,000 rows.
- Opportunities can only be opened from a qualified lead (DB-enforced).

**Phase 3 – Integrations** (details in [docs/INTEGRATIONS.md](docs/INTEGRATIONS.md))
- Meta Lead Ads webhook: verify handshake, `X-Hub-Signature-256` check, server-side Graph read, mapping to an attributed lead (campaign, ad set, ad, form, answers). One leadgen id creates one lead; replays create none.
- WhatsApp Cloud API webhook: signed inbound messages and delivery/read updates, keyed by business-scoped user id, click-to-WhatsApp ad referral kept, STOP opt-out, statuses never go backwards.
- WhatsApp inbox: views (all, unread, unreviewed, mine), human classification (audited), assignment, opt-out toggle, same-phone lead suggestions, link or create lead (never automatic).
- Website form endpoint: Zod validation, required consent, UTM/gclid capture, honeypot, time-to-submit, link count, per-IP rate limit, CORS allow-list, idempotent submission id.
- Webhook ledger with retry (Meta retry plus manual Retry button) and visible errors.
- Integrations page: state per provider, missing env var names, endpoint URLs, last verified/event/error, live Test connection (read-only Graph call), test events that never write leads, enable/disable.
- Health fields (verified, last event, errors) can only be written by the server, enforced by a DB trigger.

**Phase 4 – Sales and documents**
- Opportunities open only from a qualified lead ("Open opportunity" on the lead page), with stages and a required reason for lost.
- Discovery meetings (time, attendees, Meet link pasted by hand, notes, questions, actions, recording consent).
- Research with findings labelled **verified** (needs a source link or note, DB-enforced) or **hypothesis**; AI findings can only be hypotheses.
- BRD versions: one open draft per opportunity, submit needs objectives, scope and a deliverable, approve/reject by `brd.approve` only (audited). Approved, rejected and superseded versions are immutable; changes create a new version copied from the last.
- Services catalogue with pricing model, list price, deliverables and task template (task | role | hours). Internal role rates, floor prices and direct costs are visible to `pricing.internal` only.
- Quotations need an approved BRD; lines from the catalogue or custom, complimentary lines at zero but still costed internally, discounts, optional tax label and % entered by a person (no tax is assumed). Totals are computed in the database.
- Internal cost panel (hours × role rate + direct + vendor) and contribution shown only to `pricing.internal`. Approval by `quotes.approve`; below floor or below break-even needs an admin and a reason. Number `BBM-Q-YYYY-NNNN` assigned on approval.
- After approval: mark sent (the user shares the PDF; NEXORA sends nothing), record client acceptance with evidence. Acceptance freezes a snapshot and supersedes other open versions; accepted quotes cannot be edited or re-versioned (change request in a later phase).
- Quotation and BRD PDFs on the BBM letterhead (Barlow fonts, mark, gradient rule, page X of Y, DRAFT watermark until approved). Accepted quotes print from the frozen snapshot. Letterhead details come from Settings → Organisation details; no address is printed until one is entered.

**Phase 5 – Clients, onboarding and agreements**
- "Convert to client" on an accepted quotation creates the client (once per quotation), copies the lead contact, sets the BD as account manager, marks the lead converted and the opportunity won. Audited.
- Client profile: legal name, entity type, GST registration and GSTIN, PAN (format-checked), PO requirement, billing address, links; contacts with signatory and billing flags.
- Onboarding checklist generated from entity type, GST and PO flags and the services in the accepted quotation, so clients are not asked for every document. Clients answer in the portal; staff verify, reject with a note or mark not needed. Passwords and OTPs are refused in answers (DB constraint and form check). Completion needs every required item verified.
- Agreement templates (MOU, agreement, SOW, NDA) hold BBM's own wording; active versions are locked. Placeholders are filled only from stored records; anything missing stays visible as `{{placeholder}}` and blocks approval.
- Agreements: generated from the accepted quotation snapshot, edited only as drafts, approved by `agreements.approve` with a SHA-256 fingerprint of the approved text and a `BBM-A-YYYY-NNNN` number; then locked. PDF on the letterhead.
- Signatures (manual provider): request a signer, then an admin records signed / declined / cancelled with evidence. The request is tied to the approved text fingerprint; a signed agreement cannot change.

**Phase 6 – Engagements**
- An engagement belongs to a client and moves Draft → Commercial review → Sent → Signed → Payment condition met → Active, then Paused / Completed / Terminated / Expired. "Signed" needs a signed agreement of the same client; "Active" needs a person to confirm the agreed payment condition with evidence. Terms lock once the engagement is sent.
- One-time projects: scope, exclusions, acceptance criteria, payment condition, and an original due date that never changes; a revised date comes only from an accepted delay or an amendment.
- Retainers: period frequency (monthly, quarterly or custom days), per-period commitments (e.g. 12 social posts, 1 report five days after period end) with client review days. Activation generates every period in the contract term and each period's deliverables with target dates.
- The unused-deliverables policy is required for every retainer (expire, carry forward, or approver decides); there is no default. Closing a period applies it; under "approver decides" a period cannot close until each unfinished item is expired or carried forward by `engagements.approve`.
- Deliverable workflow: Planned → Production → Internal QA → Submitted → Awaiting client → Revision / Approved → Publishing → Delivered → Closed, enforced in the database. Only the client (portal) or staff recording the client's decision with a note can approve or ask for changes.
- A decision after the review window creates a delay record with a proposed new date; the contract and the original date are not touched. Accepting a delay (by `engagements.approve`) sets the revised date. Staff can also record delays for late inputs, vendors or internal reasons.
- Pause, resume, end-date change, renewal and termination happen only through an authorised amendment with a reason (immutable, audited). Renewal adds the new periods. While paused, work buttons are hidden.
- Print deliverables get long-lead production stages (brief to vendor production and delivery).
- Client portal shows items waiting for the client's approval with the decision date.
- Billing stays separate from delivery: nothing in engagements changes invoices or payments.

**Phase 7 – Delivery and manpower**
- Tasks per engagement with owner, assignee, role, priority, planned start/due, acceptance criteria, planned hours, and actual hours from approved timesheets. Tasks can be added once an engagement is signed; work starts only while it is active.
- "Generate tasks from services": one-time projects use the accepted quotation's services and their task templates (hours × quantity); retainers generate tasks per deliverable of a chosen period from the service set on each commitment. Running it twice adds nothing.
- Dependencies within an engagement, with loop detection. A task cannot start until everything it depends on is done, even when the employee cannot see the other task.
- Employees see only their own tasks (My work) with client and engagement names, can move status (including blocked with a reason), and cannot change details, close or cancel. Clients see no tasks.
- Team board for project managers and admins: overdue, due in 3 days, blocked, waiting for client input, over planned hours, unassigned.
- People: salaried and contract team members, skills, weekly capacity, open planned hours, login link, leave requests and approval. A project manager is assigned to a client through the engagements they manage.
- Timesheets: daily entries against a task (client work) or a non-client category; max 16 hours a day; submit for approval; approvers cannot approve their own time; approved entries are locked.
- Two ledgers: delivery hours (approved timesheet hours) and payable hours for contractors, which the approver can set lower than the hours worked but never higher, with the agreed rate snapshotted.
- Internal cost per engagement (approved hours × salaried cost per productive hour or contract rate) is visible only to `people.costs` / `pricing.internal`, with a warning when a rate is missing. Never shown to clients or employees.

**Phase 8 – Finance and communications**
- Tax rules are configured by an admin (Settings, Tax rules) as BBM's accountant advises. Nothing about GST status or rate is assumed; charging tax is refused until BBM's tax registration is in Organisation details.
- Invoice drafts come from the commercial record: one-time engagements copy the accepted quotation's agreed line totals; retainers bill the quotation's monthly items once per period (one live invoice per period). Lines can be added or removed while a draft.
- Issuing is a person's action (`finance.write`): it assigns `PREFIX/YY-YY/NNNN` per Indian financial year, requires the client's legal name and billing address (and PO number where the client needs one), freezes BBM's and the client's billing details, and locks the invoice. Corrections after issue are credit notes; an unpaid invoice can be voided with a reason (its number stays used).
- Invoice PDF on the BBM letterhead from the frozen snapshot, with taxable value, each tax, total, credits, received and balance due; clients download their own issued invoices from the portal.
- Payments are recorded only by `payments.reconcile` with a method, reference (UTR, cheque no.) and evidence, never in the future; receipts are numbered `BBM-R-YYYY-NNNN`. Partial payments, later allocation of unapplied money, TDS recorded when the client deducted it, and outstanding balance per invoice. Payments, allocations and credit notes cannot be edited.
- Expenses (vendor bills, media spend, subscriptions, travel, production, office) as direct cost when linked to an engagement or overhead otherwise. Tool subscriptions with renewal dates, seats, limits and percentage allocation to engagements. Contractor payouts against approved, unpaid payable hours.
- Engagement profitability (restricted to `finance.read` / `pricing.internal`): quoted, invoiced, credited, received, outstanding, direct expenses, people cost, contribution; never shown to clients. Billing never changes delivery state.
- Communication gate: every email and WhatsApp reply is a draft → submitted → approved by `comms.approve` → sent by `comms.send`. Approval is tied to a hash of recipients, subject, body and attachments; any change, including adding or removing an attachment, sends it back to draft. The approver approves the exact version on screen (a stale view is refused).
- Gmail adapter (users.messages.send, `gmail.send` scope) builds the RFC 2822 message with quotation, agreement or invoice PDFs generated at send time, never from Google Drive. WhatsApp replies use the Cloud API text message only inside the 24-hour window and never to opted-out contacts; outside it the send is refused (approved templates are not set up). The provider's message id, status and errors are stored; "sent" means the provider accepted it, not that it was delivered. Without credentials the send is recorded as awaiting credentials and nothing is sent.
- BBM writes its own email templates per purpose (proposal/BRD, agreement/advance, onboarding, progress, asset reminder/delay, change request, handover, renewal, invoice); none ship with NEXORA.
- In-app notifications for unassigned leads, due follow-ups, connector failures, overdue client decisions, task deadlines, retainer period ends, renewals, overdue invoices, tool renewals and pending timesheets, generated idempotently (dedupe keys) by `/api/cron/notifications` (Bearer `CRON_SECRET`) or "Check now". Channels per type are configurable; routine email notifications stay off until BBM sets a policy.

**Phase 9 – AI, referrals, reports, mobile**
- AI gateway: signed-in staff with `ai.use` → the minimum data for the task, read through that person's own permissions → Ollama (default, BBM's own server) or Claude (only if an admin allows cloud AI, it is configured, and the monthly token budget remains) → strict JSON schema → business rules → a suggestion a person reviews. AI never writes to a record.
- Uses: lead summary with a suggested next step; email draft (becomes an ordinary draft that still needs approval); requirements, actions and open questions from discovery notes; engagement delivery health from hours, deliverables, delays and client decisions (no prices or costs are sent).
- Safety: email, WhatsApp and notes are fenced as untrusted data and the model is told to ignore instructions inside them; emails and phone numbers are removed before cloud AI by default; email drafts that state an amount not in the records are rejected; every request is logged (who, purpose, provider, model, tokens, latency, outcome; inputs are not stored) and the log cannot be edited. Without credentials a request is recorded as awaiting credentials and nothing is invented.
- Settings, AI: provider, cloud permission, contact redaction, Claude token budget, Ollama connection test (checks the configured model is installed), recent requests.
- Referral partners with unique codes; a lead can be attributed to one partner only; points per referral and per conversion are set by BBM (default 0); conversion points release only when the configured payment condition (first payment, or first invoice fully paid) is met from recorded payments; rewards are recorded against the points balance; the points ledger cannot be edited.
- Reports: executive, CRM and sales, marketing attribution by campaign, projects (planned hours marked as estimates), retainers, manpower, finance, tools, referrals. Each section only for the matching permission. Ad spend is shown as not connected.
- Installable app: manifest with proper icons and shortcuts, a service worker that shows an offline page and never caches pages or data (client data must not stay on a lost phone). Phone dialling (tel:) and mobile layouts were already in place.
- Fixed in passing: the scheduled notifications route was behind the sign-in redirect; it is now reachable by the scheduler and still requires `CRON_SECRET`.

**Phase 10 – Production readiness**
- Security headers on every response: nonce-based Content Security Policy generated per request (`strict-dynamic`, no inline scripts without the nonce, `frame-ancestors 'none'`), HSTS, `X-Frame-Options: DENY`, `nosniff`, a strict referrer policy.
- Release gates in `tests/db/security.test.ts`: every public table has RLS; every SECURITY DEFINER function pins `search_path`; the anonymous role cannot use the `app` schema, can run only `my_permissions()`, and reads no rows.
- Monitoring: every server error becomes one structured JSON log line with the request id; optional alert webhook (`ERROR_ALERT_WEBHOOK_URL`); `/api/health` for uptime checks.
- Backups: `scripts/backup-db.sh` (database dump + checksum), `scripts/restore-check.sh` (restores into a scratch database, checks RLS and row counts, then drops it), `scripts/backup-storage.mjs` (all private buckets with a checksum manifest).
- First owner: `scripts/bootstrap-owner.mjs` invites the first super admin and refuses once one exists. `supabase/seed.sql` deliberately ships no demo data.
- CI workflow: lint, types, unit tests, migrations on an empty Postgres 16 plus the database/RLS tests, production build.
- Documentation (spec §22): ARCHITECTURE, DEPLOYMENT (local, staging, production, scheduler, webhooks), SECURITY (threat controls, secret rotation, known gaps), RUNBOOKS (backup, restore, outages, webhooks, lockouts, breach), DATA_RETENTION (blank periods for BBM's legal review), OPERATOR_GUIDE, CLIENT_PORTAL_GUIDE, RELEASE_CHECKLIST, and DATABASE_REFERENCE (role–permission matrix, 84 tables, 49 RPCs, generated by `scripts/gen-db-docs.mjs`).

**Added after Phase 10 – Service estimator (requested by Jirle, 25 Dec 2026)**
- Estimates (Sales, Estimates): pick services, answer each service's sizing questions (pages, posts, stories, reels, SEO maintenance days, platforms...), add listed add-ons or a custom add-on priced from hours at the standard hourly rate, mark lines complimentary, apply a negotiated reduction. Shows work hours and fees, split into one-time and monthly, with GST 18% (rate stated by BBM; stored as the tax rule "GST 18%").
- Totals are recalculated by the database; the screen mirrors them live. Client PDF on the BBM letterhead, with or without hours. Duplicate, mark as shared, archive.
- "Copy into quotation" moves every line into a draft quotation (hours become the internal estimate) for the normal approval flow; the estimate is then frozen.
- Rate card (Settings, Estimator rates): 12 services, 31 sizing questions, 34 add-ons. **Draft**: MOU prices were used where they exist (logo, website, creatives, AI reels, WhatsApp automation and maintenance, Google Business, pamphlet); other hours and prices are proposals. A notice shows until an admin ticks "rates confirmed". Review copy: BBM-Estimator-Rate-Card-DRAFT.xlsx.

## Pending

- BBM to review and confirm the estimator rate card (Settings, Estimator rates).

- Push notifications (need device registration, consent and VAPID keys) and an Android APK (Capacitor), after the web app settles.
- Payment gateway webhook (Razorpay or another provider) once BBM chooses one; payments are recorded from bank evidence until then.
- Approved WhatsApp message templates (for messages outside the 24-hour window) once BBM has them approved in WhatsApp Manager.
- A scheduler calling `/api/cron/notifications` on the hosted deployment.
- eSign provider adapter (choice pending with BBM) and storing signed copies and checklist files in private Storage once the hosted project exists.
- Store generated PDFs in the private `commercial-documents` bucket once a hosted Supabase project exists (no local Storage API); agreements/MOU/SOW from BBM templates in Phase 5.
- WhatsApp media download into private Storage.
- Hosted deployment: Supabase project, app host, scheduler, uptime monitor (steps in docs/DEPLOYMENT.md).
- MFA enforcement for staff sign-in (profiles have the flag; sign-in does not enforce it yet).
- Data retention periods from BBM's legal adviser; nothing is deleted automatically until then.

## Blocked

- Nothing blocked. Code is pushed to branch `nexora-build` with draft PR #1. The Claude GitHub App is not installed on the organisation, so CI and review events are checked by hand.

## Credential-dependent (built in test mode, never shown as live)

| Integration | Needs | Current state |
|---|---|---|
| Meta Lead Ads | META_APP_ID, META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, META_ACCESS_TOKEN, META_PAGE_ID; Page subscribed to `leadgen` | Awaiting credentials |
| WhatsApp Business Platform | META_APP_SECRET, META_WEBHOOK_VERIFY_TOKEN, META_ACCESS_TOKEN, WHATSAPP_BUSINESS_ACCOUNT_ID, WHATSAPP_PHONE_NUMBER_ID | Awaiting credentials |
| WhatsApp media download to Storage | Live access token | Not built (metadata stored) |
| Website form | SUPABASE_SERVICE_ROLE_KEY; WEBSITE_ALLOWED_ORIGINS for browser posts | Ready once deployed |
| Google Ads lead-form sync | A verified API contract + developer token | Not built; use website form (gclid) or CSV import |
| Gmail sending | GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, GMAIL_REFRESH_TOKEN (scope `gmail.send`, a sensitive scope needing Google's app verification), GMAIL_SENDER | Awaiting credentials; drafts and approvals work |
| WhatsApp replies | META_ACCESS_TOKEN, WHATSAPP_PHONE_NUMBER_ID | Awaiting credentials; approval gate and 24-hour rule enforced |
| AI (Ollama, default) | OLLAMA_BASE_URL, OLLAMA_MODEL, optional OLLAMA_API_KEY for a proxy | Awaiting credentials; requests are logged as such |
| AI (Claude, optional) | ANTHROPIC_API_KEY, ANTHROPIC_MODEL, plus admin permission and a token budget in Settings, AI | Awaiting credentials; off by policy until allowed |
| Notification scheduler | CRON_SECRET and a scheduler on the host | Awaiting deployment; "Check now" works |
| Error alerts | ERROR_ALERT_WEBHOOK_URL (Slack or incident tool incoming webhook) | Optional; structured error logs work without it |

## Needs verification on hosted Supabase

- `revoke_user_sessions` deletes rows in `auth.sessions`. Verified locally against Supabase Auth v2.186.0; confirm on the hosted project in staging.
- `scripts/backup-storage.mjs` (Storage backup with SHA-256 manifest) is written but untested: there is no local Storage API.
- Local tests use a small shim for Supabase's `auth` and `storage` schemas (`tests/db/supabase_shim.sql`). Run the migrations once against a real Supabase project before go-live.

## Known decisions

- Next.js 16 `proxy.ts` (replaces middleware) handles session refresh and request IDs.
- Components are hand-written in the BBM palette (shadcn registry is not reachable from the build environment).
- Times are shown in IST.
- The repository README on `main` was kept as written. Where it differs from the specification (demo data, dark theme), the specification is followed: no mock data, BBM ivory palette.

## Hosting: Netlify (25 Dec 2026)

- `netlify.toml` (build command, Node 22) and `netlify/functions/cron-notifications.mjs` (hourly Scheduled Function for the notification job).
- Fixed: PDF fonts and the BBM mark were bundled only for `/api/sales/**`; estimate PDFs would have failed on any serverless host. Now traced for every route (checked in the build's trace files).
- DEPLOYMENT.md has the Netlify steps. Not deployed: needs BBM's Netlify account and the Supabase project.
