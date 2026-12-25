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
- Replies are not built yet. They will go through the human approval gate in the communications module.

## BBM website form

- Endpoint: `POST {APP_BASE_URL}/api/public/website-lead` (JSON).
- Server-to-server posts (for example from the website's Node server) need no CORS. For browser posts, list the site's origin in `WEBSITE_ALLOWED_ORIGINS`.
- Fields: `name` (required), `phone` and/or `email` (one is required), `company`, `service`, `message`, `consent` (must be `true`), `consent_text`, `page_url`, `utm_source/medium/campaign/term/content`, `gclid`, `fbclid`, `submission_id` (recommended: a UUID per submission, for idempotency).
- Spam protection: a hidden `website` field (must stay empty), `rendered_at` (ms timestamp when the form rendered; posts under 2.5 s are dropped), more than 3 links are dropped, and 10 posts per IP per 10 minutes. Spam gets a normal-looking success response.
- A post with a `gclid` is saved as source **Google** ("Google Ads via website form"). Otherwise it is saved as **Website**.

## Google Ads

Direct lead-form sync is **not built**. No official API or webhook contract for Google Ads lead forms was verified during the build, and the spec forbids inventing one. Until one is verified, Google leads arrive through the website form (with `gclid`) or CSV import with source Google.
