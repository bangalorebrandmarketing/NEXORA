-- Phase 8b: communication approval gate and notifications.
-- Every outbound email or WhatsApp message is a draft that an authorised person approves.
-- Approval is bound to a hash of recipients, content and attachments: any change after
-- approval sends the draft back for approval. Sending happens on the server only, through
-- the provider adapters; the provider's message id, status and error are recorded, and an
-- accepted API call is recorded as "sent", never as "delivered".

-- ---------------------------------------------------------------- templates (written by BBM)
create table public.email_templates (
  id uuid primary key default gen_random_uuid(),
  purpose text not null check (purpose in ('proposal_brd', 'agreement_advance', 'onboarding', 'commencement_progress',
    'asset_reminder_delay', 'change_request', 'deliverable_handover', 'renewal', 'invoice', 'other')),
  name text not null check (length(trim(name)) between 1 and 120),
  subject text not null check (length(trim(subject)) between 1 and 300),
  body text not null check (length(trim(body)) between 1 and 20000),
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger email_templates_updated_at before update on public.email_templates for each row execute function app.set_updated_at();
create trigger email_templates_audit after insert or update on public.email_templates
  for each row execute function app.audit_row('purpose', 'name', 'active');

-- ---------------------------------------------------------------- drafts (email + WhatsApp)
create or replace function app.valid_emails(p text[]) returns boolean
language sql immutable set search_path = '' as $$
  select coalesce(bool_and(a ~* '^[^@\s<>,;"]+@[^@\s<>,;"]+\.[^@\s<>,;"]+$'), true) from unnest(p) a
$$;
create table public.email_drafts (
  id uuid primary key default gen_random_uuid(),
  channel text not null default 'email' check (channel in ('email', 'whatsapp')),
  purpose text,
  template_id uuid references public.email_templates(id) on delete set null,
  client_id uuid references public.clients(id) on delete restrict,
  engagement_id uuid references public.engagements(id) on delete restrict,
  lead_id uuid references public.leads(id) on delete restrict,
  wa_conversation_id uuid references public.whatsapp_conversations(id) on delete restrict,
  to_addresses text[] not null default '{}',
  cc_addresses text[] not null default '{}',
  bcc_addresses text[] not null default '{}',
  subject text,
  body text not null check (length(trim(body)) between 1 and 50000),
  status text not null default 'draft' check (status in ('draft', 'pending_approval', 'approved', 'sending', 'sent', 'failed', 'cancelled')),
  content_hash text not null default '',
  approved_hash text,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  sent_by uuid references public.profiles(id) on delete set null,
  sent_at timestamptz,
  provider text,
  provider_message_id text,
  provider_status text,
  last_error text,
  ai_assisted boolean not null default false,
  created_by uuid not null references public.profiles(id) default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint email_needs_recipient check (channel <> 'email' or cardinality(to_addresses) >= 1),
  constraint email_needs_subject check (channel <> 'email' or length(coalesce(trim(subject), '')) >= 1),
  constraint whatsapp_needs_conversation check (channel <> 'whatsapp' or wa_conversation_id is not null),
  constraint email_addresses_valid check (app.valid_emails(to_addresses || cc_addresses || bcc_addresses))
);
create index email_drafts_status on public.email_drafts (status, created_at desc);
create trigger email_drafts_updated_at before update on public.email_drafts for each row execute function app.set_updated_at();
create trigger email_drafts_audit after insert or update on public.email_drafts
  for each row execute function app.audit_row('status', 'approved_by', 'provider_message_id', 'provider_status', 'last_error');

create table public.email_attachments (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.email_drafts(id) on delete cascade,
  kind text not null check (kind in ('quotation', 'agreement', 'invoice')),
  ref_id uuid not null,
  label text not null,
  unique (draft_id, kind, ref_id)
);

create table public.communication_approvals (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid not null references public.email_drafts(id) on delete cascade,
  decision text not null check (decision in ('approved', 'rejected')),
  content_hash text not null,
  note text,
  decided_by uuid not null references public.profiles(id),
  decided_at timestamptz not null default now()
);
create trigger communication_approvals_immutable before update on public.communication_approvals for each row execute function app.forbid_change();

-- Every attempt to hand a message to a provider, including failures and test runs.
create table public.notification_logs (
  id uuid primary key default gen_random_uuid(),
  draft_id uuid references public.email_drafts(id) on delete set null,
  channel text not null,
  provider text not null,
  outcome text not null check (outcome in ('accepted', 'failed', 'awaiting_credentials')),
  provider_message_id text,
  error text,
  attempted_by uuid references public.profiles(id) on delete set null,
  attempted_at timestamptz not null default now()
);
create trigger notification_logs_immutable before update or delete on public.notification_logs for each row execute function app.forbid_change();

create or replace function app.draft_hash(p_id uuid) returns text
language sql stable security definer set search_path = '' as $$
  select md5(concat_ws(chr(30), d.channel, array_to_string(d.to_addresses, ','), array_to_string(d.cc_addresses, ','),
           array_to_string(d.bcc_addresses, ','), coalesce(d.subject, ''), d.body, coalesce(d.wa_conversation_id::text, ''),
           coalesce((select string_agg(a.kind || ':' || a.ref_id::text, ',' order by a.kind, a.ref_id) from public.email_attachments a where a.draft_id = d.id), '')))
    from public.email_drafts d where d.id = p_id
$$;

create or replace function app.can_see_draft(p_created_by uuid, p_client uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and (p_created_by = auth.uid() or app.has_permission('comms.approve') or app.has_permission('comms.send')
         or (p_client is not null and app.has_permission('comms.draft') and app.can_read_client(p_client)))
$$;

-- Content changes on a pending or approved draft send it back to draft; sent drafts never change.
create or replace function app.guard_draft() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_rpc boolean := coalesce(current_setting('nexora.comms_rpc', true), '') = coalesce(new.id, old.id)::text;
begin
  if tg_op = 'DELETE' then
    if old.status not in ('draft', 'cancelled') then raise exception 'only drafts can be deleted' using errcode = '42501'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.approved_hash is not null or new.provider_message_id is not null or new.sent_at is not null then
      raise exception 'a message starts as a draft' using errcode = '42501';
    end if;
    if new.client_id is not null and not app.can_read_client(new.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
    return new;
  end if;
  if v_rpc then return new; end if;
  if old.status in ('sending', 'sent', 'cancelled') then raise exception 'this message can no longer change' using errcode = '42501'; end if;
  if (new.status, new.approved_hash, new.approved_by, new.approved_at, new.sent_at, new.sent_by, new.provider_message_id, new.provider_status, new.provider, new.last_error)
     is distinct from (old.status, old.approved_hash, old.approved_by, old.approved_at, old.sent_at, old.sent_by, old.provider_message_id, old.provider_status, old.provider, old.last_error)
  then raise exception 'use submit, approve or send' using errcode = '42501'; end if;
  if (new.channel, new.to_addresses, new.cc_addresses, new.bcc_addresses, new.subject, new.body, new.wa_conversation_id)
     is distinct from (old.channel, old.to_addresses, old.cc_addresses, old.bcc_addresses, old.subject, old.body, old.wa_conversation_id)
     and old.status in ('pending_approval', 'approved', 'failed') then
    new.status := 'draft'; new.approved_hash := null; new.approved_by := null; new.approved_at := null;
  end if;
  return new;
end $$;
create trigger email_drafts_guard before insert or update or delete on public.email_drafts for each row execute function app.guard_draft();

create or replace function app.draft_rehash() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('nexora.comms_rpc', new.id::text, true);
  update public.email_drafts set content_hash = app.draft_hash(new.id) where id = new.id and content_hash is distinct from app.draft_hash(new.id);
  perform set_config('nexora.comms_rpc', '', true);
  return null;
end $$;
create trigger email_drafts_rehash after insert or update on public.email_drafts for each row execute function app.draft_rehash();

-- Attachment changes count as content changes.
create or replace function app.guard_attachment() returns trigger
language plpgsql security definer set search_path = '' as $$
declare d public.email_drafts; v_draft uuid := coalesce(new.draft_id, old.draft_id);
begin
  select * into d from public.email_drafts where id = v_draft;
  if not found then return coalesce(new, old); end if;   -- cascade from a deleted draft
  if d.status in ('sending', 'sent', 'cancelled') then raise exception 'this message can no longer change' using errcode = '42501'; end if;
  if d.channel <> 'email' then raise exception 'attachments go with emails only' using errcode = '22023'; end if;
  if tg_op = 'INSERT' then
    if new.kind = 'quotation' and not exists (select 1 from public.quotations where id = new.ref_id and status in ('approved', 'sent', 'accepted')) then
      raise exception 'attach an approved quotation' using errcode = '22023'; end if;
    if new.kind = 'agreement' and not exists (select 1 from public.agreements where id = new.ref_id and status <> 'void') then
      raise exception 'that agreement cannot be attached' using errcode = '22023'; end if;
    if new.kind = 'invoice' and not exists (select 1 from public.invoices where id = new.ref_id and status in ('issued', 'partially_paid', 'paid')) then
      raise exception 'attach an issued invoice' using errcode = '22023'; end if;
  end if;
  return coalesce(new, old);
end $$;
create or replace function app.attachment_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_draft uuid := coalesce(new.draft_id, old.draft_id);
begin
  perform set_config('nexora.comms_rpc', v_draft::text, true);
  update public.email_drafts set content_hash = app.draft_hash(v_draft),
    status = case when status in ('pending_approval', 'approved', 'failed') then 'draft' else status end,
    approved_hash = case when status in ('pending_approval', 'approved', 'failed') then null else approved_hash end,
    approved_by = case when status in ('pending_approval', 'approved', 'failed') then null else approved_by end,
    approved_at = case when status in ('pending_approval', 'approved', 'failed') then null else approved_at end
   where id = v_draft;
  perform set_config('nexora.comms_rpc', '', true);
  return null;
end $$;
create trigger email_attachments_guard before insert or update or delete on public.email_attachments for each row execute function app.guard_attachment();
create trigger email_attachments_changed after insert or update or delete on public.email_attachments for each row execute function app.attachment_changed();

create or replace function public.submit_draft(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.email_drafts;
begin
  select * into d from public.email_drafts where id = p_id for update;
  if not found or not app.is_staff() or not (d.created_by = auth.uid() or app.has_permission('comms.approve')) or not app.has_permission('comms.draft') then
    raise exception 'not allowed' using errcode = '42501'; end if;
  if d.status <> 'draft' then raise exception 'only a draft can be submitted' using errcode = '22023'; end if;
  perform set_config('nexora.comms_rpc', p_id::text, true);
  update public.email_drafts set status = 'pending_approval' where id = p_id;
  perform set_config('nexora.comms_rpc', '', true);
end $$;

-- An authorised person approves exactly what they see; the hash pins it.
create or replace function public.decide_draft(p_id uuid, p_approve boolean, p_note text default null, p_seen_hash text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.email_drafts; v_hash text;
begin
  if not (app.is_staff() and app.has_permission('comms.approve')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.email_drafts where id = p_id for update;
  if not found or (d.client_id is not null and not app.can_read_client(d.client_id)) then raise exception 'not allowed' using errcode = '42501'; end if;
  if d.status <> 'pending_approval' then raise exception 'this message is not waiting for approval' using errcode = '22023'; end if;
  v_hash := app.draft_hash(p_id);
  if p_seen_hash is not null and p_seen_hash <> v_hash then raise exception 'the message changed while you were reviewing it; review it again' using errcode = '22023'; end if;
  if not p_approve and length(coalesce(trim(p_note), '')) = 0 then raise exception 'say what needs changing' using errcode = '22023'; end if;
  insert into public.communication_approvals (draft_id, decision, content_hash, note, decided_by)
  values (p_id, case when p_approve then 'approved' else 'rejected' end, v_hash, p_note, auth.uid());
  perform set_config('nexora.comms_rpc', p_id::text, true);
  if p_approve then
    update public.email_drafts set status = 'approved', approved_hash = v_hash, approved_by = auth.uid(), approved_at = now() where id = p_id;
  else
    update public.email_drafts set status = 'draft' where id = p_id;
  end if;
  perform set_config('nexora.comms_rpc', '', true);
end $$;

create or replace function public.cancel_draft(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.email_drafts;
begin
  select * into d from public.email_drafts where id = p_id for update;
  if not found or not app.is_staff() or not (d.created_by = auth.uid() or app.has_permission('comms.approve')) then raise exception 'not allowed' using errcode = '42501'; end if;
  if d.status in ('sending', 'sent', 'cancelled') then raise exception 'this message can no longer be cancelled' using errcode = '22023'; end if;
  perform set_config('nexora.comms_rpc', p_id::text, true);
  update public.email_drafts set status = 'cancelled' where id = p_id;
  perform set_config('nexora.comms_rpc', '', true);
end $$;

-- Step 1 of a send: lock the approved draft. Fails unless the content still matches the approval.
create or replace function public.claim_send(p_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare d public.email_drafts; c public.whatsapp_contacts;
begin
  if not (app.is_staff() and app.has_permission('comms.send')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.email_drafts where id = p_id for update;
  if not found or (d.client_id is not null and not app.can_read_client(d.client_id)) then raise exception 'not allowed' using errcode = '42501'; end if;
  if d.status not in ('approved', 'failed') or d.approved_hash is null then raise exception 'send only after approval' using errcode = '22023'; end if;
  if d.approved_hash <> app.draft_hash(p_id) then raise exception 'the message changed after approval; it needs approval again' using errcode = '22023'; end if;
  if d.channel = 'whatsapp' then
    select ct.* into c from public.whatsapp_conversations cv join public.whatsapp_contacts ct on ct.id = cv.contact_id where cv.id = d.wa_conversation_id;
    if c.opted_out then raise exception 'this contact opted out of WhatsApp messages' using errcode = '22023'; end if;
    if c.last_inbound_at is null or c.last_inbound_at < now() - interval '24 hours' then
      raise exception 'outside WhatsApp''s 24-hour reply window: only an approved template can be sent, and none is set up yet' using errcode = '22023';
    end if;
  end if;
  perform set_config('nexora.comms_rpc', p_id::text, true);
  update public.email_drafts set status = 'sending', sent_by = auth.uid(), last_error = null where id = p_id;
  perform set_config('nexora.comms_rpc', '', true);
  return jsonb_build_object('id', d.id, 'channel', d.channel, 'to', d.to_addresses, 'cc', d.cc_addresses, 'bcc', d.bcc_addresses,
    'subject', d.subject, 'body', d.body,
    'wa_to', case when d.channel = 'whatsapp' then jsonb_build_object('wa_id', c.wa_id, 'user_id', c.wa_user_id) end,
    'attachments', coalesce((select jsonb_agg(jsonb_build_object('kind', a.kind, 'ref_id', a.ref_id, 'label', a.label)) from public.email_attachments a where a.draft_id = p_id), '[]'::jsonb));
end $$;

-- Step 2: record what the provider said. Only a provider-accepted call becomes "sent".
create or replace function public.record_send_result(p_id uuid, p_provider text, p_accepted boolean, p_provider_message_id text, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.email_drafts;
begin
  if not (app.is_staff() and app.has_permission('comms.send')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.email_drafts where id = p_id for update;
  if not found or d.status <> 'sending' or d.sent_by <> auth.uid() then raise exception 'this message is not being sent by you' using errcode = '22023'; end if;
  if p_accepted and coalesce(trim(p_provider_message_id), '') = '' then raise exception 'a send without a provider message id is not a send' using errcode = '22023'; end if;
  insert into public.notification_logs (draft_id, channel, provider, outcome, provider_message_id, error, attempted_by)
  values (p_id, d.channel, p_provider, case when p_accepted then 'accepted' else 'failed' end, p_provider_message_id, p_error, auth.uid());
  perform set_config('nexora.comms_rpc', p_id::text, true);
  if p_accepted then
    update public.email_drafts set status = 'sent', sent_at = now(), provider = p_provider, provider_message_id = p_provider_message_id,
      provider_status = 'accepted' where id = p_id;
    if d.channel = 'whatsapp' then
      insert into public.whatsapp_messages (conversation_id, provider_message_id, direction, message_type, body, status, status_at, sent_at, created_by)
      values (d.wa_conversation_id, p_provider_message_id, 'outbound', 'text', d.body, 'sent', now(), now(), auth.uid());
      update public.whatsapp_conversations set last_message_at = now(), last_message_preview = left(d.body, 120) where id = d.wa_conversation_id;
    end if;
  else
    update public.email_drafts set status = 'failed', provider = p_provider, last_error = left(coalesce(p_error, 'unknown error'), 1000) where id = p_id;
  end if;
  perform set_config('nexora.comms_rpc', '', true);
  perform app.log_audit(case when p_accepted then 'message_sent' else 'message_failed' end, 'email_drafts', p_id::text,
    jsonb_build_object('channel', d.channel, 'provider', p_provider, 'provider_message_id', p_provider_message_id));
end $$;

-- A send that could not reach a provider (credentials missing) leaves the approval in place.
create or replace function public.release_send(p_id uuid, p_provider text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.email_drafts;
begin
  if not (app.is_staff() and app.has_permission('comms.send')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.email_drafts where id = p_id for update;
  if not found or d.status <> 'sending' or d.sent_by <> auth.uid() then raise exception 'this message is not being sent by you' using errcode = '22023'; end if;
  insert into public.notification_logs (draft_id, channel, provider, outcome, error, attempted_by)
  values (p_id, d.channel, p_provider, 'awaiting_credentials', p_reason, auth.uid());
  perform set_config('nexora.comms_rpc', p_id::text, true);
  update public.email_drafts set status = 'approved', sent_by = null, last_error = p_reason where id = p_id;
  perform set_config('nexora.comms_rpc', '', true);
end $$;

-- ---------------------------------------------------------------- in-app notifications
create table public.notification_policies (
  kind text primary key check (kind in ('unassigned_lead', 'followup_due', 'connector_failure', 'client_approval', 'task_deadline',
    'retainer_period', 'renewal', 'invoice_overdue', 'subscription_renewal', 'timesheet_pending')),
  in_app boolean not null default true,
  email boolean not null default false,       -- routine emails need an explicit admin decision; not sent yet
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.notification_policies (kind) values ('unassigned_lead'), ('followup_due'), ('connector_failure'), ('client_approval'),
  ('task_deadline'), ('retainer_period'), ('renewal'), ('invoice_overdue'), ('subscription_renewal'), ('timesheet_pending');
create trigger notification_policies_audit after update on public.notification_policies for each row execute function app.audit_row('in_app', 'email');

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null references public.notification_policies(kind),
  title text not null,
  link text,
  dedupe_key text not null,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index notifications_user on public.notifications (user_id, read_at, created_at desc);

create or replace function app.users_with(p_permission text) returns setof uuid
language sql stable security definer set search_path = '' as $$
  select distinct p.id from public.profiles p join public.user_roles r on r.user_id = p.id
    join public.role_permissions rp on rp.role = r.role and rp.permission = p_permission
   where p.status = 'active' and p.user_type = 'staff'
$$;

-- Idempotent: each fact notifies each person once (dedupe key), so the job can run as often as needed.
create or replace function public.generate_notifications() returns int
language plpgsql security definer set search_path = '' as $$
declare v_before int; v_after int; v_today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  if auth.role() is distinct from 'service_role' and not (app.is_staff() and app.has_permission('settings.manage')) then
    raise exception 'not allowed' using errcode = '42501'; end if;
  select count(*) into v_before from public.notifications;

  drop table if exists pg_temp._n;
  create temp table _n (user_id uuid, kind text, title text, link text, dedupe_key text) on commit drop;

  insert into _n select u, 'unassigned_lead', 'New lead waiting for an owner: ' || coalesce(l.contact_name, l.company_name, 'unnamed'), '/leads/' || l.id, 'lead-unassigned:' || l.id
    from public.leads l cross join app.users_with('leads.assign') u
   where l.status = 'new' and l.owner_id is null and l.archived_at is null and l.merged_into_id is null;
  insert into _n select f.assigned_to, 'followup_due', 'Follow-up due: ' || coalesce(left(f.note, 80), f.kind), coalesce('/leads/' || f.lead_id, '/followups'), 'followup:' || f.id
    from public.followups f where f.status = 'open' and f.assigned_to is not null and f.due_at <= now() + interval '1 day';
  insert into _n select u, 'connector_failure', 'Connection problem: ' || c.display_name, '/settings/integrations', 'connector:' || c.id || ':' || c.last_error_at
    from public.integration_connections c cross join app.users_with('integrations.manage') u
   where c.enabled and c.last_error_at is not null and c.last_error_at > coalesce(c.last_verified_at, '-infinity') and c.last_error_at > coalesce(c.last_event_at, '-infinity');
  insert into _n select e.manager_id, 'client_approval', 'Client decision overdue: ' || d.title, '/engagements/' || e.id, 'client-approval:' || d.id || ':' || d.client_decision_due
    from public.deliverables d join public.engagements e on e.id = d.engagement_id
   where d.status = 'awaiting_client' and d.client_decision_due < v_today and e.manager_id is not null;
  insert into _n select m.profile_id, 'task_deadline', case when t.due_date < v_today then 'Task overdue: ' else 'Task due tomorrow: ' end || t.title,
         '/work', 'task:' || t.id || ':' || t.due_date
    from public.tasks t join public.manpower m on m.id = t.assignee_id
   where t.status not in ('done', 'cancelled') and t.due_date <= v_today + 1 and m.profile_id is not null;
  insert into _n select e.manager_id, 'retainer_period', 'Retainer period ends ' || to_char(p.end_date, 'DD Mon') || ': ' || e.title, '/engagements/' || e.id, 'period:' || p.id
    from public.retainer_periods p join public.engagements e on e.id = p.engagement_id
   where p.status <> 'closed' and p.end_date between v_today and v_today + 7 and e.status = 'active' and e.manager_id is not null;
  insert into _n select coalesce(e.manager_id, u), 'renewal', 'Contract ends ' || to_char(coalesce(e.revised_end_date, e.original_end_date), 'DD Mon YYYY') || ': ' || e.title,
         '/engagements/' || e.id, 'renewal:' || e.id || ':' || coalesce(e.revised_end_date, e.original_end_date)
    from public.engagements e left join lateral (select u from app.users_with('engagements.approve') u where e.manager_id is null) a on true
   where e.type = 'retainer' and e.status = 'active' and coalesce(e.revised_end_date, e.original_end_date) between v_today and v_today + 30
     and coalesce(e.manager_id, a.u) is not null;
  insert into _n select u, 'invoice_overdue', 'Invoice overdue: ' || i.number, '/finance/invoices/' || i.id, 'invoice-overdue:' || i.id
    from public.invoices i cross join app.users_with('finance.write') u
   where i.status in ('issued', 'partially_paid') and i.due_date < v_today;
  insert into _n select u, 'subscription_renewal', 'Tool renews ' || to_char(s.renewal_date, 'DD Mon') || ': ' || s.vendor, '/finance/tools', 'subscription:' || s.id || ':' || s.renewal_date
    from public.tool_subscriptions s cross join app.users_with('tools.manage') u
   where s.status = 'active' and s.renewal_date between v_today and v_today + 7;
  insert into _n select u, 'timesheet_pending', 'Timesheets waiting for approval', '/timesheets', 'timesheets:' || v_today
    from app.users_with('timesheets.approve') u
   where exists (select 1 from public.timesheet_entries te join public.manpower m on m.id = te.manpower_id
                  where te.status = 'submitted' and m.profile_id is distinct from u);

  insert into public.notifications (user_id, kind, title, link, dedupe_key)
  select distinct on (n.user_id, n.dedupe_key) n.user_id, n.kind, left(n.title, 300), n.link, n.dedupe_key
    from _n n join public.notification_policies p on p.kind = n.kind and p.in_app
   where n.user_id is not null
  on conflict (user_id, dedupe_key) do nothing;

  select count(*) into v_after from public.notifications;
  return v_after - v_before;
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.email_templates enable row level security;
alter table public.email_drafts enable row level security;
alter table public.email_attachments enable row level security;
alter table public.communication_approvals enable row level security;
alter table public.notification_logs enable row level security;
alter table public.notification_policies enable row level security;
alter table public.notifications enable row level security;

create policy email_templates_select on public.email_templates for select to authenticated using (app.is_staff() and app.has_permission('comms.draft'));
create policy email_templates_write on public.email_templates for all to authenticated
  using (app.is_staff() and app.has_permission('comms.approve')) with check (app.is_staff() and app.has_permission('comms.approve'));

create policy email_drafts_select on public.email_drafts for select to authenticated using (app.can_see_draft(created_by, client_id));
create policy email_drafts_insert on public.email_drafts for insert to authenticated
  with check (app.is_staff() and app.has_permission('comms.draft') and created_by = auth.uid()
              and (channel <> 'whatsapp' or app.has_permission('messaging.read')));
create policy email_drafts_update on public.email_drafts for update to authenticated
  using (app.is_staff() and app.has_permission('comms.draft') and (created_by = auth.uid() or app.has_permission('comms.approve')))
  with check (app.is_staff() and app.has_permission('comms.draft'));
create policy email_drafts_delete on public.email_drafts for delete to authenticated
  using (app.is_staff() and created_by = auth.uid());

create policy email_attachments_select on public.email_attachments for select to authenticated
  using (exists (select 1 from public.email_drafts d where d.id = draft_id and app.can_see_draft(d.created_by, d.client_id)));
create policy email_attachments_write on public.email_attachments for all to authenticated
  using (exists (select 1 from public.email_drafts d where d.id = draft_id and app.has_permission('comms.draft') and (d.created_by = auth.uid() or app.has_permission('comms.approve'))))
  with check (exists (select 1 from public.email_drafts d where d.id = draft_id and app.has_permission('comms.draft') and (d.created_by = auth.uid() or app.has_permission('comms.approve'))));

create policy approvals_select on public.communication_approvals for select to authenticated
  using (exists (select 1 from public.email_drafts d where d.id = draft_id and app.can_see_draft(d.created_by, d.client_id)));
create policy notification_logs_select on public.notification_logs for select to authenticated
  using (exists (select 1 from public.email_drafts d where d.id = draft_id and app.can_see_draft(d.created_by, d.client_id)));

create policy notification_policies_select on public.notification_policies for select to authenticated using (app.is_staff());
create policy notification_policies_update on public.notification_policies for update to authenticated
  using (app.is_staff() and app.has_permission('settings.manage')) with check (app.is_staff() and app.has_permission('settings.manage'));
create policy notifications_select on public.notifications for select to authenticated using (user_id = auth.uid());
create policy notifications_update on public.notifications for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());

grant select, insert, update, delete on public.email_templates, public.email_drafts, public.email_attachments to authenticated;
grant select on public.communication_approvals, public.notification_logs to authenticated;
grant select, update on public.notification_policies to authenticated;
grant select on public.notifications to authenticated;
grant update (read_at) on public.notifications to authenticated;
grant all on public.email_templates, public.email_drafts, public.email_attachments, public.communication_approvals,
  public.notification_logs, public.notification_policies, public.notifications to service_role;

revoke execute on function public.submit_draft(uuid), public.decide_draft(uuid, boolean, text, text), public.cancel_draft(uuid),
  public.claim_send(uuid), public.record_send_result(uuid, text, boolean, text, text), public.release_send(uuid, text, text),
  public.generate_notifications() from public, anon;
grant execute on function public.submit_draft(uuid), public.decide_draft(uuid, boolean, text, text), public.cancel_draft(uuid),
  public.claim_send(uuid), public.record_send_result(uuid, text, boolean, text, text), public.release_send(uuid, text, text),
  public.generate_notifications() to authenticated, service_role;
