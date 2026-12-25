# Security

## Access model

- Roles and permissions: see the matrix in [DATABASE_REFERENCE.md](DATABASE_REFERENCE.md). Only a super admin grants super admin; the last super admin cannot be removed.
- Every page checks a permission; every service checks it again; RLS enforces it a third time in Postgres. Client portal users see only their own client's approved documents and issued invoices.
- Internal manpower costs, rates, pricing internals and profitability need `people.costs`, `pricing.internal` or `finance.read`, and never reach the portal.

## Automated release gates (tests/db/security.test.ts)

Every public table has RLS; every SECURITY DEFINER function pins `search_path`; the anonymous role cannot use the `app` schema, can execute only `my_permissions()`, and reads no rows.

## Threats and controls

| Threat | Control |
|---|---|
| XSS | React escaping; no `dangerouslySetInnerHTML` with user data; nonce-based CSP with `strict-dynamic`, `object-src 'none'`, `base-uri 'self'` |
| CSRF | Server actions are POST-only with Next's origin check; session cookies are SameSite; webhooks use signatures, not cookies |
| SQL injection | Supabase query builder and parameterised RPCs only; no SQL built from user input |
| IDOR | RLS on every table; ids alone grant nothing |
| SSRF | No user-supplied URLs are fetched; provider URLs are fixed or from server env |
| Webhook replay / forgery | HMAC signature check on the raw body (Meta/WhatsApp); event ledger keyed by provider id makes replays no-ops |
| Malicious uploads | Private buckets with size and MIME limits; the only upload path today (lead import) parses the file as CSV/XLSX and rejects anything else; files are never served inline from a public URL. Virus scanning is not available in this stack (recorded as a known gap) |
| Brute force | Sign-in limiter (8 per email per 5 minutes) in the database |
| Secret leakage | Secrets only in `server-env.ts` behind `server-only`; `.env.example` has names only; logs never include tokens, cookies or bodies |
| Prompt injection | Untrusted text fenced, model told to ignore instructions in it, schema-only output, business rules after validation, AI cannot act |
| Unapproved messages | Send requires an approved content hash; any edit or attachment change voids approval |

## Secret rotation

Rotate when someone with access leaves, a laptop is lost, or a leak is suspected: generate the new value at the provider, update the host secret, redeploy, then revoke the old value. For the Supabase service role key and JWT secret use the dashboard's rotation, which signs everyone out. For `CRON_SECRET`, update the scheduler header at the same time.

## Known gaps (accepted for now)

No malware scanning of uploads; no MFA enforcement yet (Supabase Auth supports TOTP; the `mfa_required` flag exists on profiles but sign-in does not enforce it); push notifications not built.
