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
| 3 | Integrations: Meta, WhatsApp, website forms, Google | Not started | |
| 4 | Sales: opportunities, BRD, quotes, document generation | Not started (opportunity table exists) | |
| 5 | Onboarding and eSign | Not started | |
| 6 | Engagements: one-time projects and retainers (monthly cycles) | Not started | |
| 7 | Delivery and manpower: tasks, timesheets, internal cost | Not started | |
| 8 | Finance and communications: invoices, payments, approved email | Not started | |
| 9 | AI assistant (human-approved only) and mobile PWA polish | Not started | |
| 10 | Production readiness: backups, monitoring, runbooks, hosted verification | Not started | |

## Latest test run (25 Dec 2026, local stack)

| Suite | Result |
|---|---|
| Unit (`npm run test:unit`) | Pass |
| Database / RLS (`npm run test:db`) | Pass |
| Integration through PostgREST (`npm run test:integration`) | Pass |
| Vitest total | 5 files, 48 tests passed |
| End-to-end, Chromium (`npm run test:e2e`) | 6 of 6 passed (desktop + mobile viewport) |
| `npm run build` | Pass (19 routes) |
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

## Pending

- Phases 3–10 as listed above.
- `supabase/seed.sql` with synthetic demo data.
- SETUP.md (hosted Supabase project, Vercel or other host), ARCHITECTURE.md, ROLE_PERMISSION_MATRIX.md, runbooks.

## Blocked

- **Push to GitHub.** `bangalorebrandmarketing/NEXORA` is reachable read-only from this workspace; the connected account has no write access. Work is committed locally on `main` and will be pushed once write access is granted.

## Credential-dependent (built in test mode, never shown as live)

None yet. From Phase 3 on, each integration ships with adapter, settings UI, webhook endpoint, health status and test mode, and is marked **Awaiting credentials** until real keys are added on the server.

## Needs verification on hosted Supabase

- `revoke_user_sessions` deletes rows in `auth.sessions`. Verified locally against Supabase Auth v2.186.0; confirm on the hosted project in staging.
- Local tests use a small shim for Supabase's `auth` and `storage` schemas (`tests/db/supabase_shim.sql`). Run the migrations once against a real Supabase project before go-live.

## Known decisions

- Next.js 16 `proxy.ts` (replaces middleware) handles session refresh and request IDs.
- Components are hand-written in the BBM palette (shadcn registry is not reachable from the build environment).
- Times are shown in IST.
