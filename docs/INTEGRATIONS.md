# Integrations

All credentials are server environment variables (see `.env.example`). Nothing secret is stored in the database or sent to the browser. The Integrations page (Settings → Integrations) shows each connection's state:

| State | Meaning |
|---|---|
| Awaiting credentials | One or more required env vars are missing. The page lists their names. |
| Credentials set, not verified | Env vars exist but no live test or real event has succeeded yet. |
| Verified | A live **Test connection** succeeded, or a real event was processed. |
| Error | The latest attempt failed after the last success. The error is shown. |
| Not built yet | Google Ads direct sync (see below). |

**Run test event** pushes a documented sample through the same parser and mapper and shows what would be saved. It writes a test-flagged ledger row and never creates a lead.

## Webhook ledger

Every inbound event is stored in `webhook_events`, unique by provider and external id. A replay of a processed event does nothing. A failed event can be retried by the provider (Meta retries for up to 36 hours) or, for Lead Ads, with the **Retry** button. Retries never create a second lead.

## Meta Lead Ads

- Endpoint: `GET/POST {APP_BASE_URL}/api/webhooks/meta`
- Env: `META_APP_ID`, `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_ACCESS_TOKEN`, `META_PAGE_ID` (optional `META_GRAPH_VERSION`, default `v27.0`).
- In the Meta app: add the Webhooks product, subscribe the Page object to the `leadgen` field with the callback URL and verify token, and give the token `leads_retrieval` plus Page access (app review may apply).
- Each POST is checked against `X-Hub-Signature-256` with the app secret. The lead is then read server-side from the Graph API, mapped (standard fields to columns, custom questions kept as answers), and saved as source **Meta**, status **New**. Leads are never qualified automatically.
- Before go-live, confirm with a real test lead (Meta's Lead Ads Testing Tool) that the requested lead fields are all accepted for your app and API version.

## WhatsApp Business Platform

- Endpoint: `GET/POST {APP_BASE_URL}/api/webhooks/whatsapp`
- Env: `META_APP_SECRET`, `META_WEBHOOK_VERIFY_TOKEN`, `META_ACCESS_TOKEN`, `WHATSAPP_BUSINESS_ACCOUNT_ID`, `WHATSAPP_PHONE_NUMBER_ID`.
- Official Cloud API only. Subscribe the app to the `messages` field.
- Senders are keyed by WhatsApp's business-scoped user id, because the phone number is omitted for users who adopt a username.
- Messages land in **WhatsApp inbox** as *Unreviewed*. A person classifies the sender (prospect, client, vendor, spam, personal), assigns the chat, and links an existing lead (same-phone matches are suggested) or creates one. Nothing is linked automatically.
- A message that says only STOP or UNSUBSCRIBE marks the contact opted out. Staff can review that.
- Media: provider metadata is stored. Downloading files into private Storage is pending (needs the access token in a live environment).
- Replies are drafted from the conversation and go through the approval gate (see WhatsApp replies below).

## BBM website form

- Endpoint: `POST {APP_BASE_URL}/api/public/website-lead` (JSON).
- Server-to-server posts (for example from the website's Node server) need no CORS. For browser posts, list the site's origin in `WEBSITE_ALLOWED_ORIGINS`.
- Fields: `name` (required), `phone` and/or `email` (one is required), `company`, `service`, `message`, `consent` (must be `true`), `consent_text`, `page_url`, `utm_source/medium/campaign/term/content`, `gclid`, `fbclid`, `submission_id` (recommended: a UUID per submission, for idempotency).
- Spam protection: a hidden `website` field (must stay empty), `rendered_at` (ms timestamp when the form rendered; posts under 2.5 s are dropped), more than 3 links are dropped, and 10 posts per IP per 10 minutes. Spam gets a normal-looking success response.
- A post with a `gclid` is saved as source **Google** ("Google Ads via website form"). Otherwise it is saved as **Website**.

## Google Ads

Direct lead-form sync is **not built**. No official API or webhook contract for Google Ads lead forms was verified during the build, and the spec forbids inventing one. Until one is verified, Google leads arrive through the website form (with `gclid`) or CSV import with source Google.

## Gmail (sending approved emails)

- Sending only: `POST https://gmail.googleapis.com/gmail/v1/users/me/messages/send` with a base64url RFC 2822 message in `raw`. The OAuth token comes from `https://oauth2.googleapis.com/token` with the stored refresh token.
- Scope: `https://www.googleapis.com/auth/gmail.send` only. Google treats it as a sensitive scope, so the OAuth app needs verification (or must stay in testing with BBM's own account as a test user).
- Server env: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GMAIL_REFRESH_TOKEN`, `GMAIL_SENDER` (the mailbox the token belongs to). Never in the browser or the repository.
- A message is sent only when it is approved and unchanged since approval (hash check in the database). The Gmail message id is stored; that proves Google accepted it, not that it was delivered.
- Without the variables, pressing send records an "awaiting credentials" attempt and sends nothing.

## WhatsApp replies

- Cloud API `POST /{version}/{phone-number-id}/messages` with `type: text`, to the contact's `wa_id`, or to the business-scoped user id (`recipient`) when the user shared no phone.
- Free-form text only within 24 hours of the customer's last message; outside that window only approved templates are allowed, and none are configured yet, so the send is refused. Opted-out contacts are never messaged.
- Same approval gate as email. The returned `wamid` is stored and later status webhooks update it.

## Scheduled notifications

- `GET` or `POST /api/cron/notifications` with `Authorization: Bearer $CRON_SECRET` runs `generate_notifications()` with the service role. It is idempotent, so any interval works (hourly is enough). Without `CRON_SECRET` the route answers 503.

## AI (Ollama default, Claude optional)

- Ollama: `POST {OLLAMA_BASE_URL}/api/chat` with `stream: false` and the task's JSON schema as `format`. Health check: `GET /api/tags` must list `OLLAMA_MODEL`. Ollama has no authentication of its own: keep it on a private network, or behind a proxy that checks `OLLAMA_API_KEY` (sent as a Bearer token).
- Claude: `POST https://api.anthropic.com/v1/messages` (`x-api-key`, `anthropic-version: 2023-06-01`), answer forced through one tool whose input schema is the task schema. Used only when Settings, AI allows cloud AI and the monthly token budget is not used up. Emails and phone numbers are removed first unless an admin turns that off.
- Server env only: `OLLAMA_BASE_URL`, `OLLAMA_MODEL`, `OLLAMA_API_KEY`, `ANTHROPIC_API_KEY`, `ANTHROPIC_MODEL`, `AI_TIMEOUT_MS`.
