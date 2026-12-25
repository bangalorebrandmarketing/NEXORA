# NEXORA implementation plan

Source of truth: *NEXORA Complete Product Requirements, Architecture & Build Instructions, v1.2 (25 Dec 2026)*.
This plan is the Phase 0 deliverable (spec §0, §20). Progress lives in [`BUILD_STATUS.md`](../BUILD_STATUS.md).

## 1. What was inspected (Phase 0)

| Item | Finding | Consequence |
|---|---|---|
| GitHub repositories visible to this session | One: `isurabhijayaram` (public). It contains a single commit with a 2-line README ("Designs for Claude"). No code, no Supabase config, no deployment. | Nothing to preserve. NEXORA is a new codebase. It will be pushed to whichever repository Jirle names (pending). |
| Project files | BBM website (Eleventy, GoDaddy Node host), landing page, brand assets, MOU letterhead (`bbm-mou/`). No application code. | The MOU letterhead is the starting template for document generation (Phase 4). |
| Supabase project | No URL or keys in the environment. | Code, migrations and tests run against a local Postgres with a Supabase shim. Every connector is built as "awaiting credentials". |
| Other credentials (Meta, WhatsApp, Google, Gmail, eSign, payment, Ollama, Claude) | None present. | Adapters, settings, webhook endpoints, health status and test mode are built; nothing is labelled live. |

## 2. Architecture

Modular monolith (spec §2): one Next.js app, one Supabase project.

```
Browser (desktop / Android PWA)
   │  Supabase anon key only, session cookies (httpOnly via @supabase/ssr)
   ▼
Next.js 16 App Router (Node runtime)
   ├─ src/proxy.ts ............ session refresh, auth redirect, request IDs
   ├─ src/app/(auth) .......... sign-in, reset, invitation acceptance
   ├─ src/app/(app) ........... staff workspace (server components)
   ├─ src/app/portal .......... client portal (separate permissions)
   ├─ src/app/api/webhooks/* .. Meta, WhatsApp, website form, eSign, payment
   ├─ src/server/<domain>/* ... service functions: Zod validation, permission
   │                            checks, Supabase calls AS THE USER (RLS applies)
   └─ src/server/integrations . provider adapters (server-only secrets)
   ▼
Supabase: Postgres (RLS deny-by-default) + Auth + private Storage
```

Principles enforced in code and tests:

* **Defence in depth.** Every service checks permissions in TypeScript, and RLS enforces the same rule in Postgres. Tests try to bypass the server check and confirm the database still refuses.
* **Business rules live in the database where they must never be skipped**: human-only qualification, immutable original lead source, immutable document versions, append-only audit log, no deletes of leads/clients through the API.
* **Service role only server-side**, only after the caller is authorised (invitations, verified webhooks). `server-only` imports make leaking it into a browser bundle a build error.
* **Every save persists** through a service function that returns `{ ok, data | error, requestId }`.
* **Audit**: row triggers on sensitive tables plus explicit audit calls in RPCs; request IDs flow from the proxy to Postgres through the `x-request-id` header.

Rendering: Cache Components is off; staff pages are per-user and render dynamically.

## 3. Repository map

```
supabase/migrations/   ordered SQL migrations (schema, RLS, functions, buckets)
supabase/seed.sql      synthetic demo data for local/staging only
src/app/               routes (UI + API/webhooks)
src/components/        UI components (shadcn-style, hand-written: registry host not reachable here)
src/lib/               pure helpers (env, phone, import parsing, results)
src/server/            service functions by domain, auth/session, integrations
tests/unit/            pure logic
tests/db/              RLS, triggers, RPCs against local Postgres (as each role)
tests/integration/     service functions through supabase-js + PostgREST + RLS
docs/                  plan, architecture, RLS matrix, API, runbooks, guides
scripts/               local DB reset, utilities
```

## 4. Database migration plan

| Migration | Domain | Status |
|---|---|---|
| `…0100_foundation` | roles enum, profiles, user_roles, role_permissions, invitations, clients anchor, audit log + triggers, access helpers | done |
| `…0200_crm` | lead_sources, leads, activities, import batches/rows, duplicates, merges, call_logs, followups, qualification_reviews, opportunities + RPCs | done |
| `…0300_reference_data` | default role-permission matrix, lead sources and priorities | done |
| `…0400_storage_documents` | 10 private buckets + object policies, documents, document_versions | done |
| `…0500_admin_and_limits` | session revocation, security events, rate limiter, RPC grants | done |
| `…0600_integrations` | integration_connections (encrypted tokens), webhook_events, integration_events, sync_runs, whatsapp_* | Phase 3 |
| `…0700_sales` | client profile fields, client_contacts, discovery, research (+facts vs hypotheses), brd_versions, services, service_templates, pricing_rules, client_services, quotations | Phase 4 |
| `…0800_onboarding` | onboarding_checklists/items, client_assets, agreements, signature_requests | Phase 5 |
| `…0900_engagements` | engagements, engagement_terms, retainer_periods, deliverable_templates, scheduled_deliverables, production_schedules, client_review_cycles, deliverable_approvals, delay_records, change_requests | Phase 6 |
| `…1000_delivery_people` | projects, tasks, task_dependencies, deliverables, employees, contractors, attendance, leave, allocations, timesheets, manpower_payments, cost rates (restricted) | Phase 7 |
| `…1100_finance_comms` | invoices, invoice_items, payments, allocations, credit notes, expenses, vendors, subscriptions, project_costs, tax_rules, email_drafts, email_attachments, communication_approvals, notifications | Phase 8 |
| `…1200_ai_growth` | ai_requests, referral_partners, referrals, points, rewards, campaigns, metrics, tool_usage | Phase 9 |

## 5. Connector dependency list

| Connector | Needs from BBM | Built without credentials |
|---|---|---|
| Supabase | Project URL, anon key, service-role key; run migrations; Auth email templates & SMTP; MFA enabled | Everything runs locally against Postgres + PostgREST |
| Meta Lead Ads | App ID/secret, webhook verify token, page access token, `leads_retrieval` + page permissions, app review | Webhook endpoint (verify + signature), lead fetch adapter, idempotency, health, test mode |
| WhatsApp Business (Cloud API) | WABA ID, phone number ID, access token, app secret, verify token, approved templates | Webhook endpoint, message/status processing, media download to Storage, inbox |
| Google Ads | OAuth client, developer token, customer ID, refresh token | OAuth flow, adapter, documented CSV import fallback |
| Gmail | OAuth consent screen, `gmail.compose`/`gmail.send` scopes verified | Draft + approval gate; send adapter in test mode |
| Calendar / Meet | Calendar API scopes | Adapter + manual Meet URL fallback |
| eSign (eMudhra / Protean / other) | Provider choice, API credentials, callback secret | Provider-neutral adapter + callback endpoint |
| Payment gateway | Provider choice, keys, webhook secret | Manual reconciliation from evidence; webhook adapter skeleton |
| Ollama | Private endpoint URL, model, network policy | AI gateway with schema validation; disabled until configured |
| Claude (optional) | API key, model, budget, data-sharing policy | Same gateway, off by default |
| GA4 | Property ID + access | Read-only metrics adapter |

## 6. Phased checklist

Exit criteria are from spec §20. Each phase ends with BUILD_STATUS.md updated.

0. **Setup**: inspection, this plan, BUILD_STATUS. ✔
1. **Foundation**: auth (invite-only, reset, sessions, suspend/revoke), roles/permissions, RLS, storage, audit, app shell. Exit: security tests + persistent CRUD.
2. **CRM**: lead inbox, manual entry, CSV/XLSX import with mapping/preview/duplicates/error report, calls (dialler + outcome dialog), follow-up calendar, qualification review, duplicate merge. Exit: CRM tests.
3. **Integrations**: Meta, WhatsApp, website form, Google adapters/webhooks, integrations page. Exit: verified events, idempotency (replay = no duplicate), diagnostics.
4. **Sales/docs**: discovery, research, BRD versions, service catalogue, pricing & contribution maths, quotes, agreements, PDF/DOCX generation on BBM letterhead.
5. **Onboarding**: client profile, generated checklist, private assets, eSign adapter.
6. **Engagements**: one-time vs retainer, period generation, scheduled deliverables, print long-lead stages, client delay records, renewal, change requests.
7. **Delivery**: projects/tasks from templates, dependencies, manpower, timesheets, costing (restricted).
8. **Finance/comms**: invoices from approved schedules, partial payments, reconciliation, expenses, Gmail drafts + exact-content approval gate, notifications.
9. **AI/mobile**: AI gateway (Ollama default, Claude optional), reports, referrals, PWA.
10. **Production**: monitoring, backup/restore runbook, security review, deployment docs, release checklist.

## 7. Assumptions (safest reversible defaults, all configurable)

* Time zone for calendars and due dates: Asia/Kolkata.
* Default phone country: IN.
* Currency INR; no tax rate or GST status is assumed (spec §12). Tax rules are configuration entered by BBM.
* Admin role has finance read but not finance write; only Finance and Super Admin record payments.
* Business Development sees its own and unassigned leads; Admin/Super Admin see all.
* Retainer unused-deliverable policy has no default; it must be chosen per agreement.
* Imports: CSV and XLSX up to 5 MB / 5,000 rows per batch.
* shadcn/ui components are hand-written in the same style because the shadcn registry host is not reachable from the build environment; the components are plain React + Tailwind and can be swapped for registry versions later.
