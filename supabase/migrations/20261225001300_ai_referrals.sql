-- Phase 9: AI gateway records and policy, referral partners and rewards.
-- AI only drafts and recommends. Nothing here lets AI output change a record by itself:
-- every AI request is logged, and a person decides what (if anything) to use.

-- ---------------------------------------------------------------- AI policy (single row)
create table public.ai_settings (
  id boolean primary key default true check (id),
  default_provider text not null default 'ollama' check (default_provider in ('ollama', 'claude', 'off')),
  claude_allowed boolean not null default false,            -- data-sharing policy: cloud AI only when an admin allows it
  redact_contacts_for_cloud boolean not null default true,  -- strip emails and phone numbers before sending to cloud AI
  claude_monthly_token_budget int not null default 0 check (claude_monthly_token_budget >= 0),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.ai_settings (id) values (true);
create trigger ai_settings_audit after update on public.ai_settings
  for each row execute function app.audit_row('default_provider', 'claude_allowed', 'redact_contacts_for_cloud', 'claude_monthly_token_budget');

-- ---------------------------------------------------------------- AI request log
create table public.ai_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references public.profiles(id),
  purpose text not null check (purpose in ('lead_summary', 'email_draft', 'discovery_extract', 'engagement_health')),
  entity_type text not null check (entity_type in ('lead', 'client', 'discovery', 'engagement')),
  entity_id uuid not null,
  provider text not null check (provider in ('ollama', 'claude', 'none')),
  model text,
  status text not null check (status in ('succeeded', 'failed', 'rejected', 'awaiting_credentials', 'over_budget', 'disabled')),
  input_chars int not null default 0 check (input_chars >= 0),
  redacted boolean not null default false,
  input_tokens int check (input_tokens >= 0),
  output_tokens int check (output_tokens >= 0),
  latency_ms int check (latency_ms >= 0),
  output jsonb,
  error text,
  review text not null default 'pending' check (review in ('pending', 'used', 'discarded')),
  reviewed_at timestamptz,
  created_at timestamptz not null default now()
);
create index ai_requests_user on public.ai_requests (user_id, created_at desc);
create index ai_requests_entity on public.ai_requests (entity_type, entity_id, created_at desc);
create index ai_requests_month on public.ai_requests (provider, created_at);

-- Only the review fields can change, only once, and only by the person who asked.
create or replace function app.guard_ai_request() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (to_jsonb(new) - array['review', 'reviewed_at']) is distinct from (to_jsonb(old) - array['review', 'reviewed_at']) then
    raise exception 'AI request records cannot be changed.' using errcode = '22023';
  end if;
  if old.review <> 'pending' and new.review is distinct from old.review then
    raise exception 'This AI suggestion was already reviewed.' using errcode = '22023';
  end if;
  if new.review <> old.review then
    if old.user_id is distinct from auth.uid() and auth.uid() is not null then
      raise exception 'Only the person who asked can review this suggestion.' using errcode = '42501';
    end if;
    new.reviewed_at := now();
  end if;
  return new;
end $$;
create trigger ai_requests_guard before update on public.ai_requests
  for each row execute function app.guard_ai_request();
create trigger ai_requests_no_delete before delete on public.ai_requests
  for each row execute function app.forbid_change();

-- Tokens used on Claude this calendar month (Asia/Kolkata), for the budget check.
create or replace function public.ai_claude_tokens_this_month() returns bigint
language sql stable security definer set search_path = '' as $$
  select coalesce(sum(coalesce(input_tokens, 0) + coalesce(output_tokens, 0)), 0)
  from public.ai_requests
  where provider = 'claude'
    and created_at >= (date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata');
$$;

-- ---------------------------------------------------------------- Referral partners
create table public.referral_partners (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9-]{2,19}$'),
  name text not null check (length(trim(name)) between 1 and 200),
  organisation text,
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone text,
  notes text,
  active boolean not null default true,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger referral_partners_updated_at before update on public.referral_partners
  for each row execute function app.set_updated_at();
create trigger referral_partners_audit after insert or update on public.referral_partners
  for each row execute function app.audit_row('code', 'name', 'active');

alter table public.leads
  add constraint leads_referral_partner_fk foreign key (referral_partner_id) references public.referral_partners(id) on delete set null;

-- Points and the payment condition are configured by an admin; nothing is assumed.
create table public.referral_settings (
  id boolean primary key default true check (id),
  points_per_referral int not null default 0 check (points_per_referral >= 0),
  points_per_conversion int not null default 0 check (points_per_conversion >= 0),
  release_condition text not null default 'first_invoice_paid'
    check (release_condition in ('first_payment_received', 'first_invoice_paid')),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.referral_settings (id) values (true);
create trigger referral_settings_audit after update on public.referral_settings
  for each row execute function app.audit_row('points_per_referral', 'points_per_conversion', 'release_condition');

-- One attribution per lead: the unique lead_id prevents duplicate attribution.
create table public.referrals (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.referral_partners(id) on delete restrict,
  lead_id uuid not null unique references public.leads(id) on delete restrict,
  status text not null default 'referred' check (status in ('referred', 'reward_released', 'void')),
  attributed_by uuid references public.profiles(id) on delete set null,
  attributed_at timestamptz not null default now(),
  released_at timestamptz,
  released_by uuid references public.profiles(id) on delete set null,
  release_evidence text,
  void_reason text,
  constraint void_has_reason check (status <> 'void' or length(trim(coalesce(void_reason, ''))) >= 5)
);
create index referrals_partner on public.referrals (partner_id, attributed_at desc);

-- Points ledger (append-only). Redemptions are negative.
create table public.referral_points (
  id uuid primary key default gen_random_uuid(),
  partner_id uuid not null references public.referral_partners(id) on delete restrict,
  referral_id uuid references public.referrals(id) on delete restrict,
  kind text not null check (kind in ('referral', 'conversion', 'redemption')),
  points int not null check (points <> 0),
  note text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  constraint sign_matches_kind check ((kind = 'redemption') = (points < 0))
);
create unique index referral_points_once on public.referral_points (referral_id, kind) where referral_id is not null;
create trigger referral_points_immutable before update or delete on public.referral_points
  for each row execute function app.forbid_change();

create or replace function app.guard_referral() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(current_setting('nexora.referral_rpc', true), '') <> new.id::text then
    raise exception 'Referrals change only through attribute, release or void.' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger referrals_guard before insert or update on public.referrals
  for each row execute function app.guard_referral();
create trigger referrals_no_delete before delete on public.referrals
  for each row execute function app.forbid_change();

create or replace function public.attribute_referral(p_lead uuid, p_code text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  v_partner public.referral_partners;
  v_lead public.leads;
  v_id uuid := gen_random_uuid();
  v_pts int;
begin
  if not (app.is_staff() and app.has_permission('referrals.manage')) then
    raise exception 'You are not allowed to attribute referrals.' using errcode = '42501';
  end if;
  select * into v_partner from public.referral_partners where code = upper(trim(p_code));
  if v_partner.id is null then raise exception 'No referral partner has the code %.', upper(trim(p_code)) using errcode = '22023'; end if;
  if not v_partner.active then raise exception 'That referral partner is inactive.' using errcode = '22023'; end if;
  select * into v_lead from public.leads where id = p_lead;
  if v_lead.id is null then raise exception 'Lead not found.' using errcode = 'P0002'; end if;
  if v_lead.merged_into_id is not null then raise exception 'This lead was merged; attribute the surviving lead.' using errcode = '22023'; end if;
  if exists (select 1 from public.referrals where lead_id = p_lead) then
    raise exception 'This lead is already attributed to a referral partner.' using errcode = '22023';
  end if;
  perform set_config('nexora.referral_rpc', v_id::text, true);
  insert into public.referrals (id, partner_id, lead_id, attributed_by) values (v_id, v_partner.id, p_lead, auth.uid());
  perform set_config('nexora.referral_rpc', '', true);
  update public.leads set referral_partner_id = v_partner.id where id = p_lead;
  select points_per_referral into v_pts from public.referral_settings;
  if v_pts > 0 then
    insert into public.referral_points (partner_id, referral_id, kind, points, note)
    values (v_partner.id, v_id, 'referral', v_pts, 'Referred lead');
  end if;
  perform app.add_lead_activity(p_lead, 'system', 'Attributed to referral partner ' || v_partner.code, jsonb_build_object('partner_id', v_partner.id));
  perform app.log_audit('referral.attribute', 'referral', v_id::text, jsonb_build_object('lead', p_lead, 'partner', v_partner.id));
  return v_id;
end $$;

-- Conversion points are released only when the configured payment condition is met, from recorded payments.
create or replace function public.release_referral_reward(p_referral uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_ref public.referrals;
  v_client uuid;
  v_cond text;
  v_pts int;
  v_evidence text;
begin
  if not (app.is_staff() and app.has_permission('referrals.manage')) then
    raise exception 'You are not allowed to release referral rewards.' using errcode = '42501';
  end if;
  select * into v_ref from public.referrals where id = p_referral for update;
  if v_ref.id is null then raise exception 'Referral not found.' using errcode = 'P0002'; end if;
  if v_ref.status <> 'referred' then raise exception 'This referral is already %.', replace(v_ref.status, '_', ' ') using errcode = '22023'; end if;
  select client_id into v_client from public.leads where id = v_ref.lead_id;
  if v_client is null then raise exception 'The referred lead has not become a client yet.' using errcode = '22023'; end if;
  select release_condition, points_per_conversion into v_cond, v_pts from public.referral_settings;
  if v_cond = 'first_payment_received' then
    select 'Payment ' || p.receipt_number into v_evidence from public.payments p where p.client_id = v_client order by p.received_on limit 1;
  else
    select 'Invoice ' || i.number || ' paid' into v_evidence from public.invoices i where i.client_id = v_client and i.status = 'paid' order by i.issue_date limit 1;
  end if;
  if v_evidence is null then
    raise exception 'The payment condition (%) is not met yet.', replace(v_cond, '_', ' ') using errcode = '22023';
  end if;
  perform set_config('nexora.referral_rpc', p_referral::text, true);
  update public.referrals set status = 'reward_released', released_at = now(), released_by = auth.uid(), release_evidence = v_evidence
  where id = p_referral;
  perform set_config('nexora.referral_rpc', '', true);
  if v_pts > 0 then
    insert into public.referral_points (partner_id, referral_id, kind, points, note)
    values (v_ref.partner_id, p_referral, 'conversion', v_pts, v_evidence);
  end if;
  perform app.log_audit('referral.release', 'referral', p_referral::text, jsonb_build_object('evidence', v_evidence, 'points', v_pts));
  return v_pts;
end $$;

create or replace function public.void_referral(p_referral uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v_ref public.referrals;
begin
  if not (app.is_staff() and app.has_permission('referrals.manage')) then
    raise exception 'You are not allowed to void referrals.' using errcode = '42501';
  end if;
  select * into v_ref from public.referrals where id = p_referral for update;
  if v_ref.id is null then raise exception 'Referral not found.' using errcode = 'P0002'; end if;
  if v_ref.status <> 'referred' then raise exception 'Only an unreleased referral can be voided.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_reason, ''))) < 5 then raise exception 'Give a reason (at least 5 characters).' using errcode = '22023'; end if;
  perform set_config('nexora.referral_rpc', p_referral::text, true);
  update public.referrals set status = 'void', void_reason = trim(p_reason) where id = p_referral;
  perform set_config('nexora.referral_rpc', '', true);
  perform app.log_audit('referral.void', 'referral', p_referral::text, jsonb_build_object('reason', trim(p_reason)));
end $$;

create or replace function public.redeem_referral_points(p_partner uuid, p_points int, p_note text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_balance int; v_id uuid;
begin
  if not (app.is_staff() and app.has_permission('referrals.manage')) then
    raise exception 'You are not allowed to record rewards.' using errcode = '42501';
  end if;
  if p_points is null or p_points <= 0 then raise exception 'Points must be more than zero.' using errcode = '22023'; end if;
  if length(trim(coalesce(p_note, ''))) < 3 then raise exception 'Describe the reward given.' using errcode = '22023'; end if;
  perform 1 from public.referral_partners where id = p_partner for update;
  if not found then raise exception 'Referral partner not found.' using errcode = 'P0002'; end if;
  select coalesce(sum(points), 0) into v_balance from public.referral_points where partner_id = p_partner;
  if p_points > v_balance then raise exception 'Only % points are available.', v_balance using errcode = '22023'; end if;
  insert into public.referral_points (partner_id, kind, points, note) values (p_partner, 'redemption', -p_points, trim(p_note))
  returning id into v_id;
  perform app.log_audit('referral.redeem', 'referral_partner', p_partner::text, jsonb_build_object('points', p_points, 'note', trim(p_note)));
  return v_id;
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.ai_settings enable row level security;
alter table public.ai_requests enable row level security;
alter table public.referral_partners enable row level security;
alter table public.referral_settings enable row level security;
alter table public.referrals enable row level security;
alter table public.referral_points enable row level security;

create policy ai_settings_select on public.ai_settings for select to authenticated using (app.is_staff());
create policy ai_settings_update on public.ai_settings for update to authenticated
  using (app.is_staff() and app.has_permission('settings.manage')) with check (app.is_staff() and app.has_permission('settings.manage'));

create policy ai_requests_select on public.ai_requests for select to authenticated
  using (app.is_staff() and (user_id = auth.uid() or app.has_permission('settings.manage') or app.has_permission('audit.read')));
create policy ai_requests_insert on public.ai_requests for insert to authenticated
  with check (app.is_staff() and app.has_permission('ai.use') and user_id = auth.uid());
create policy ai_requests_update on public.ai_requests for update to authenticated
  using (app.is_staff() and user_id = auth.uid()) with check (user_id = auth.uid());

create policy referral_partners_select on public.referral_partners for select to authenticated
  using (app.is_staff() and (app.has_permission('referrals.manage') or app.has_permission('reports.read') or app.has_permission('leads.write')));
create policy referral_partners_write on public.referral_partners for all to authenticated
  using (app.is_staff() and app.has_permission('referrals.manage')) with check (app.is_staff() and app.has_permission('referrals.manage'));
create policy referral_settings_select on public.referral_settings for select to authenticated using (app.is_staff());
create policy referral_settings_update on public.referral_settings for update to authenticated
  using (app.is_staff() and app.has_permission('referrals.manage')) with check (app.is_staff() and app.has_permission('referrals.manage'));
create policy referrals_select on public.referrals for select to authenticated
  using (app.is_staff() and (app.has_permission('referrals.manage') or app.has_permission('reports.read')));
create policy referral_points_select on public.referral_points for select to authenticated
  using (app.is_staff() and (app.has_permission('referrals.manage') or app.has_permission('reports.read')));

grant select, update on public.ai_settings to authenticated;
grant select, insert on public.ai_requests to authenticated;
grant update (review) on public.ai_requests to authenticated;
grant select, insert, update on public.referral_partners to authenticated;
grant select, update on public.referral_settings to authenticated;
grant select on public.referrals, public.referral_points to authenticated;
grant all on public.ai_settings, public.ai_requests, public.referral_partners, public.referral_settings,
  public.referrals, public.referral_points to service_role;

revoke execute on function public.ai_claude_tokens_this_month(), public.attribute_referral(uuid, text),
  public.release_referral_reward(uuid), public.void_referral(uuid, text), public.redeem_referral_points(uuid, int, text) from public, anon;
grant execute on function public.ai_claude_tokens_this_month(), public.attribute_referral(uuid, text),
  public.release_referral_reward(uuid), public.void_referral(uuid, text), public.redeem_referral_points(uuid, int, text)
  to authenticated, service_role;
