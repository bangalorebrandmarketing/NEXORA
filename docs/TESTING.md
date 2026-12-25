# Testing NEXORA

Four layers. Each phase adds tests at every layer it touches.

| Layer | Command | Needs | What it proves |
|---|---|---|---|
| Unit | `npm run test:unit` | nothing | Pure logic: phone normalisation, import parsing/validation, schemas |
| Database | `npm run test:db` | Postgres 16 on :54322 | Migrations apply; RLS, triggers and RPCs behave per role |
| Integration | `npm run test:integration` | Postgres + PostgREST | Service layer through the real Supabase client, as each role |
| End-to-end | `npm run test:e2e` | Full local stack + Chromium | Real browser flows on desktop and mobile viewports |

## Local stack (no Docker)

1. Postgres 16 on port 54322 (socket in `/tmp`).
2. `npm run db:reset:local` creates `nexora_test` from `tests/db/supabase_shim.sql` plus every migration. Set `NEXORA_TEST_DB` to target another database (`nexora_it`, `nexora_e2e`).
3. Integration tests start PostgREST on 54399 against `nexora_it` (see `tests/integration/global-setup.ts`).
4. End-to-end runs against `nexora_e2e` with Supabase Auth (GoTrue) on 9999, PostgREST on 54401, `scripts/local-supabase-gateway.mjs` on 54400 and `next start` on 3000. `.env.local` holds local-only keys and is never committed.

Local e2e users (invited, then signed up through local GoTrue): `owner@bbm.test` (super admin), `bd@bbm.test` (business development), `pm@bbm.test` (project manager) and `employee@bbm.test` (employee). The delivery spec seeds only its precondition (an active engagement) directly in `nexora_e2e`.

The e2e global setup clears `rate_limits` in `nexora_e2e` before each run, because the sign-in limiter (8 attempts per email per 5 minutes) is real and the suite signs the same test users in several times. It refuses to run against any database not named `nexora_e2e`.

After applying a new migration to a running PostgREST database, run `notify pgrst, 'reload schema'` or new tables return "not in the schema cache".

## Security and recovery checks

- `tests/db/security.test.ts` is a release gate: RLS on every public table, `search_path` pinned on every SECURITY DEFINER function, and no anonymous access beyond `my_permissions()`.
- `scripts/backup-db.sh` and `scripts/restore-check.sh` are tested by backing up a database and restoring it into a scratch database (see RUNBOOKS.md). `scripts/backup-storage.mjs` needs a hosted Supabase project and is not yet tested.
- CI (`.github/workflows/ci.yml`) runs lint, type check, unit tests, migrations on an empty Postgres 16 plus the database tests, and the production build. Integration and browser tests need GoTrue and PostgREST and run locally.

## Rules

- No mocks for the database or auth in DB, integration or e2e tests.
- Never skip or weaken a test to get green; fix the code or the test's wrong expectation, and say which.
- Every RLS rule gets a positive and a negative test (the role that may, and one that may not).
