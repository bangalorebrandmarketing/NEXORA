-- Phase 3: integrations, webhook ledger, WhatsApp inbox.
-- Secrets never live in these tables: credentials stay in server environment
-- variables. Rows hold only non-secret configuration, health and events.

create type public.integration_provider as enum (
  'meta_lead_ads', 'whatsapp', 'website_form', 'google_ads'
);
create type public.webhook_status as enum ('received', 'processed', 'ignored', 'failed', 'needs_review');
create type public.wa_classification as enum ('unreviewed', 'prospect', 'client', 'vendor', 'spam', 'personal');
create type public.wa_direction as enum ('inbound', 'outbound');
create type public.wa_message_status as enum ('received', 'queued', 'sent', 'delivered', 'read', 'played', 'failed');

-- One row per provider account (a Meta page, a WhatsApp number, the website).
create table public.integration_connections (
  id uuid primary key default gen_random_uuid(),
  provider public.integration_provider not null,
  account_ref text not null default 'default',      -- page id, phone number id; never a token
  display_name text not null,
  enabled boolean not null default true,
  config jsonb not null default '{}'::jsonb,         -- non-secret options only
  scopes text[] not null default '{}',
  last_verified_at timestamptz,                      -- set only by a successful live test connection
  last_event_at timestamptz,
  last_error text,
  last_error_at timestamptz,
  token_expires_at timestamptz,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, account_ref)
);

-- Every inbound webhook, unique per provider + external id (replay-safe).
create table public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider public.integration_provider not null,
  external_id text not null,
  event_type text not null,
  connection_id uuid references public.integration_connections(id) on delete set null,
  signature_valid boolean not null,
  test_mode boolean not null default false,
  payload jsonb not null,
  status public.webhook_status not null default 'received',
  attempts integer not null default 1,
  error text,
  lead_id uuid references public.leads(id) on delete set null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  unique (provider, external_id)
);
create index webhook_events_status_idx on public.webhook_events (status, received_at desc);

create table public.sync_runs (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid not null references public.integration_connections(id) on delete cascade,
  kind text not null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  items integer not null default 0,
  error text,
  started_by uuid references public.profiles(id) on delete set null
);

-- WhatsApp ---------------------------------------------------------------
create table public.whatsapp_accounts (
  id uuid primary key default gen_random_uuid(),
  connection_id uuid references public.integration_connections(id) on delete set null,
  business_account_id text not null,
  phone_number_id text not null unique,
  display_phone_number text,
  created_at timestamptz not null default now()
);

create table public.whatsapp_contacts (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.whatsapp_accounts(id) on delete cascade,
  wa_user_id text not null,             -- business-scoped user id (always present)
  wa_id text,                           -- phone-based id; omitted for username-only users
  phone_e164 text,
  profile_name text,
  username text,
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  classification public.wa_classification not null default 'unreviewed',
  classified_by uuid references public.profiles(id) on delete set null,
  classified_at timestamptz,
  opted_out boolean not null default false,
  opted_out_at timestamptz,
  last_inbound_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (account_id, wa_user_id)
);

create table public.whatsapp_conversations (
  id uuid primary key default gen_random_uuid(),
  contact_id uuid not null unique references public.whatsapp_contacts(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  unread_count integer not null default 0 check (unread_count >= 0),
  last_message_at timestamptz,
  last_message_preview text,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index whatsapp_conversations_recent_idx on public.whatsapp_conversations (last_message_at desc);

create table public.whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.whatsapp_conversations(id) on delete cascade,
  provider_message_id text not null unique,
  direction public.wa_direction not null,
  message_type text not null,
  body text,
  media jsonb,            -- provider media id, mime type, sha256; storage_path once downloaded
  referral jsonb,         -- click-to-WhatsApp ad metadata
  context jsonb,
  status public.wa_message_status not null,
  status_at timestamptz,
  errors jsonb,
  sent_at timestamptz not null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index whatsapp_messages_conv_idx on public.whatsapp_messages (conversation_id, sent_at);

-- Status updates never move a message backwards (read cannot become delivered).
create or replace function app.wa_status_rank(s public.wa_message_status) returns int
language sql immutable set search_path = '' as $$
  select case s when 'received' then 0 when 'queued' then 1 when 'sent' then 2
    when 'delivered' then 3 when 'read' then 4 when 'played' then 5 when 'failed' then 6 end
$$;

create or replace function app.guard_wa_message() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.provider_message_id <> old.provider_message_id or new.direction <> old.direction
     or new.conversation_id <> old.conversation_id or coalesce(new.body, '') <> coalesce(old.body, '') then
    raise exception 'whatsapp message content is immutable' using errcode = '22023';
  end if;
  if app.wa_status_rank(new.status) < app.wa_status_rank(old.status) and old.status <> 'failed' then
    new.status := old.status;
    new.status_at := old.status_at;
  end if;
  return new;
end $$;
create trigger guard_wa_message before update on public.whatsapp_messages
  for each row execute function app.guard_wa_message();

create or replace function app.wa_message_inserted() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.whatsapp_conversations
     set last_message_at = greatest(coalesce(last_message_at, new.sent_at), new.sent_at),
         last_message_preview = left(coalesce(new.body, '[' || new.message_type || ']'), 140),
         unread_count = unread_count + case when new.direction = 'inbound' then 1 else 0 end,
         closed_at = case when new.direction = 'inbound' then null else closed_at end,
         updated_at = now()
   where id = new.conversation_id;
  if new.direction = 'inbound' then
    update public.whatsapp_contacts c set last_inbound_at = new.sent_at, updated_at = now()
      from public.whatsapp_conversations v
     where v.id = new.conversation_id and c.id = v.contact_id;
  end if;
  return null;
end $$;
create trigger wa_message_inserted after insert on public.whatsapp_messages
  for each row execute function app.wa_message_inserted();

-- Human classification is recorded and audited; linking to a lead is a human step.
create or replace function app.guard_wa_contact() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.wa_user_id <> old.wa_user_id or new.account_id <> old.account_id then
    raise exception 'contact identity is immutable' using errcode = '22023';
  end if;
  if new.classification is distinct from old.classification then
    new.classified_by := auth.uid();
    new.classified_at := now();
  end if;
  if new.opted_out and not old.opted_out then new.opted_out_at := now(); end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_wa_contact before update on public.whatsapp_contacts
  for each row execute function app.guard_wa_contact();

create trigger audit_wa_contacts after update on public.whatsapp_contacts
  for each row execute function app.audit_row('classification', 'lead_id', 'client_id', 'opted_out');
create trigger audit_wa_conversations after update on public.whatsapp_conversations
  for each row execute function app.audit_row('assigned_to', 'closed_at');
create trigger audit_integration_connections after insert or update on public.integration_connections
  for each row execute function app.audit_row('provider', 'account_ref', 'display_name', 'enabled', 'last_verified_at');

-- Permissions -------------------------------------------------------------
insert into public.role_permissions (role, permission)
select r::public.app_role, p from (values
  ('super_admin', 'messaging.read'), ('super_admin', 'messaging.manage'),
  ('admin', 'messaging.read'), ('admin', 'messaging.manage'),
  ('business_development', 'messaging.read'), ('business_development', 'messaging.manage'),
  ('project_manager', 'messaging.read')
) as v(r, p)
on conflict do nothing;

-- RLS ---------------------------------------------------------------------
alter table public.integration_connections enable row level security;
alter table public.webhook_events enable row level security;
alter table public.sync_runs enable row level security;
alter table public.whatsapp_accounts enable row level security;
alter table public.whatsapp_contacts enable row level security;
alter table public.whatsapp_conversations enable row level security;
alter table public.whatsapp_messages enable row level security;

create policy integration_connections_select on public.integration_connections for select to authenticated
  using (app.has_permission('integrations.read'));
create policy integration_connections_update on public.integration_connections for update to authenticated
  using (app.has_permission('integrations.manage')) with check (app.has_permission('integrations.manage'));
create policy webhook_events_select on public.webhook_events for select to authenticated
  using (app.has_permission('integrations.read'));
create policy sync_runs_select on public.sync_runs for select to authenticated
  using (app.has_permission('integrations.read'));

create policy whatsapp_accounts_select on public.whatsapp_accounts for select to authenticated
  using (app.has_permission('messaging.read') or app.has_permission('integrations.read'));
create policy whatsapp_contacts_select on public.whatsapp_contacts for select to authenticated
  using (app.has_permission('messaging.read'));
create policy whatsapp_contacts_update on public.whatsapp_contacts for update to authenticated
  using (app.has_permission('messaging.manage')) with check (app.has_permission('messaging.manage'));
create policy whatsapp_conversations_select on public.whatsapp_conversations for select to authenticated
  using (app.has_permission('messaging.read'));
create policy whatsapp_conversations_update on public.whatsapp_conversations for update to authenticated
  using (app.has_permission('messaging.manage')) with check (app.has_permission('messaging.manage'));
create policy whatsapp_messages_select on public.whatsapp_messages for select to authenticated
  using (app.has_permission('messaging.read'));
-- No insert/delete policies: inbound rows are written by the verified webhook
-- (service role, server-only); outbound sending arrives with the Phase 8 approval gate.

grant select, update on public.integration_connections, public.whatsapp_contacts, public.whatsapp_conversations to authenticated;
grant select on public.webhook_events, public.sync_runs, public.whatsapp_accounts, public.whatsapp_messages to authenticated;
grant all on public.integration_connections, public.webhook_events, public.sync_runs, public.whatsapp_accounts,
  public.whatsapp_contacts, public.whatsapp_conversations, public.whatsapp_messages to service_role;

-- Default connection rows so the Integrations page lists every provider.
insert into public.integration_connections (provider, account_ref, display_name) values
  ('meta_lead_ads', 'default', 'Meta Lead Ads'),
  ('whatsapp', 'default', 'WhatsApp Business Platform'),
  ('website_form', 'default', 'BBM website form'),
  ('google_ads', 'default', 'Google Ads')
on conflict do nothing;

-- Health fields are written only by the server (service role) after a real
-- event or a real test connection; staff can change name, enabled and config.
create or replace function app.guard_integration_connection() returns trigger
language plpgsql set search_path = '' as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' and (
       new.provider <> old.provider or new.account_ref <> old.account_ref
    or new.last_verified_at is distinct from old.last_verified_at
    or new.last_event_at is distinct from old.last_event_at
    or new.last_error is distinct from old.last_error
    or new.last_error_at is distinct from old.last_error_at
    or new.token_expires_at is distinct from old.token_expires_at
    or new.scopes is distinct from old.scopes) then
    raise exception 'integration health is recorded by the server only' using errcode = '42501';
  end if;
  new.updated_at := now();
  if coalesce(auth.role(), '') <> 'service_role' then new.updated_by := auth.uid(); end if;
  return new;
end $$;
create trigger guard_integration_connection before update on public.integration_connections
  for each row execute function app.guard_integration_connection();
