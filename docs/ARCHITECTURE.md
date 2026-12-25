# Architecture

The full design rationale is in [IMPLEMENTATION_PLAN.md](IMPLEMENTATION_PLAN.md) §2. This page is the short map for a developer.

## Layers

| Layer | Where | Rule |
|---|---|---|
| Edge of the app | `src/proxy.ts` | Session refresh, sign-in redirect, request id, per-request CSP nonce |
| Pages | `src/app/(app)`, `src/app/portal`, `src/app/(auth)` | Server components. Each page calls `requireStaffPage(permission)` (or the portal guard) first |
| Server actions | `src/app/**/actions.ts` | `runAction(zodSchema, input, fn)`: authenticate, validate, call one service, return `{ ok, data | error, requestId }` |
| Services | `src/server/<domain>/*.ts` | `import "server-only"`. Check permissions in TypeScript, then call Supabase **as the user**, so RLS applies again |
| Database | `supabase/migrations/*.sql` | RLS on every table, business rules in triggers and SECURITY DEFINER RPCs, append-only audit log |
| Integrations | `src/server/integrations`, `src/server/comms/providers.ts`, `src/server/ai/providers.ts` | Secrets only from `src/lib/server-env.ts`; adapters report "awaiting credentials" when unset |
| Admin client | `src/lib/supabase/admin.ts` | Service role. Used only after the caller is verified (webhook signature, cron secret, invitations) |

## Rendering

Cache Components and static rendering are off for app pages on purpose: almost every screen is per-user, permission-checked data, and the CSP nonce is generated per request. Static files (`/icons`, `/offline.html`, `/sw.js`, the manifest) bypass the proxy.

## Rules that the database enforces (not only the UI)

Human-only lead qualification; immutable original lead source; immutable accepted quotations, approved agreements and issued invoices; status changes only through RPCs (GUC flag set to the row id); payments only from evidence by reconcilers; email/WhatsApp sending only for an approved, unchanged content hash; referral attribution once per lead; AI request log immutable; internal costs readable only with `people.costs` / `pricing.internal`.

## Generated reference

`docs/DATABASE_REFERENCE.md` (role–permission matrix, tables, RPCs) is produced by `node scripts/gen-db-docs.mjs` after `npm run db:reset:local`.
