-- NEXORA CRM: sources, leads, imports, duplicates, calls, follow-ups,
-- human qualification, opportunities.

create type public.lead_status as enum (
  'new', 'contact_attempted', 'connected', 'interested', 'qualified',
  'discovery_scheduled', 'opportunity', 'proposal_in_progress', 'proposal_sent',
  'negotiation', 'converted', 'nurture', 'lost', 'archived'
);
create type public.call_outcome as enum (
  'connected', 'no_answer', 'switched_off', 'busy', 'wrong_number',
  'call_back_requested', 'not_interested', 'interested'
);

-- ---------------------------------------------------------------- sources
create table public.lead_sources (
  code text primary key check (code ~ '^[a-z_]+$'),
  name text not null,
  default_priority smallint not null check (default_priority between 1 and 9),
  capture_method text not null,
  active boolean not null default true,
  sort_order smallint not null default 100,
  updated_at timestamptz not null default now()
);
create trigger lead_sources_updated_at before update on public.lead_sources
  for each row execute function app.set_updated_at();
create trigger lead_sources_audit after insert or update or delete on public.lead_sources
  for each row execute function app.audit_row('code', 'default_priority', 'active');

-- ---------------------------------------------------------------- import batches
create table public.lead_import_batches (
  id uuid primary key default gen_random_uuid(),
  file_name text not null,
  storage_path text,
  source_code text not null references public.lead_sources(code),
  status text not null default 'uploaded'
    check (status in ('uploaded', 'mapped', 'previewed', 'importing', 'imported', 'failed', 'cancelled')),
  column_mapping jsonb not null default '{}'::jsonb,
  default_country text not null default 'IN' check (default_country ~ '^[A-Z]{2}$'),
  total_rows int not null default 0,
  created_count int not null default 0,
  updated_count int not null default 0,
  skipped_count int not null default 0,
  error_count int not null default 0,
  uploaded_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- ---------------------------------------------------------------- leads
create table public.leads (
  id uuid primary key default gen_random_uuid(),
  contact_name text check (contact_name is null or length(contact_name) <= 200),
  company_name text check (company_name is null or length(company_name) <= 200),
  phone_raw text,
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  phone_needs_correction boolean not null default false,
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  website text,
  location text,
  industry text,
  requirement text,
  original_source text not null references public.lead_sources(code),
  source_detail text,
  campaign_id text,
  campaign_name text,
  adset_id text,
  ad_id text,
  form_id text,
  utm_source text,
  utm_medium text,
  utm_campaign text,
  utm_term text,
  utm_content text,
  external_ref text,
  source_metadata jsonb not null default '{}'::jsonb,
  referral_partner_id uuid,
  import_batch_id uuid references public.lead_import_batches(id) on delete set null,
  captured_at timestamptz not null default now(),
  priority smallint not null check (priority between 1 and 9),
  status public.lead_status not null default 'new',
  owner_id uuid references public.profiles(id) on delete set null,
  tags text[] not null default '{}',
  consent_marketing boolean not null default false,
  consent_captured_at timestamptz,
  consent_text text,
  last_activity_at timestamptz,
  next_followup_at timestamptz,
  qualified_at timestamptz,
  qualified_by uuid references public.profiles(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  lost_reason text,
  merged_into_id uuid references public.leads(id) on delete set null,
  archived_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint lead_has_contact check (
    coalesce(phone_e164, phone_raw, email, contact_name, company_name) is not null
  ),
  constraint converted_needs_client check (status <> 'converted' or client_id is not null),
  constraint lost_needs_reason check (status <> 'lost' or length(coalesce(lost_reason, '')) > 0)
);
create index leads_status on public.leads (status) where archived_at is null;
create index leads_owner on public.leads (owner_id, status);
create index leads_phone on public.leads (phone_e164) where phone_e164 is not null;
create index leads_email on public.leads (lower(email)) where email is not null;
create index leads_next_followup on public.leads (next_followup_at) where next_followup_at is not null;
create index leads_source on public.leads (original_source, captured_at desc);
create trigger leads_updated_at before update on public.leads
  for each row execute function app.set_updated_at();
create trigger leads_audit after insert or update on public.leads
  for each row execute function app.audit_row('status', 'owner_id', 'priority', 'original_source', 'qualified_at', 'qualified_by', 'client_id', 'lost_reason', 'merged_into_id', 'archived_at');

-- Statuses that are only reachable after a human qualification approval.
create or replace function app.requires_qualification(p_status public.lead_status) returns boolean
language sql immutable as $$
  select p_status in ('qualified', 'discovery_scheduled', 'opportunity', 'proposal_in_progress',
                      'proposal_sent', 'negotiation', 'converted')
$$;

create or replace function app.guard_lead() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_qualifying boolean := coalesce(current_setting('nexora.qualifying_lead', true) = new.id::text, false);
begin
  if tg_op = 'INSERT' then
    if new.qualified_at is not null or new.qualified_by is not null or app.requires_qualification(new.status) then
      if not v_qualifying then
        raise exception 'a new lead cannot start as qualified' using errcode = '23514';
      end if;
    end if;
    return new;
  end if;

  if new.original_source is distinct from old.original_source
     or new.captured_at is distinct from old.captured_at
     or new.import_batch_id is distinct from old.import_batch_id then
    raise exception 'original source, capture time and import batch cannot be changed' using errcode = '23514';
  end if;

  if (new.qualified_at is distinct from old.qualified_at or new.qualified_by is distinct from old.qualified_by)
     and not v_qualifying then
    raise exception 'qualification can only be recorded through a qualification review' using errcode = '42501';
  end if;

  if app.requires_qualification(new.status) and new.qualified_at is null then
    raise exception 'lead must be approved by a human qualification review before status %', new.status using errcode = '23514';
  end if;
  if new.status = 'qualified' and old.status is distinct from 'qualified' and not v_qualifying then
    raise exception 'only a qualification review can mark a lead qualified' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger leads_guard before insert or update on public.leads
  for each row execute function app.guard_lead();

-- ---------------------------------------------------------------- activity timeline (append-only)
create table public.lead_activities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  kind text not null check (kind in (
    'created', 'note', 'status_change', 'call', 'followup', 'assignment', 'qualification',
    'import', 'merge', 'duplicate', 'email', 'whatsapp', 'meeting', 'conversion', 'system')),
  body text,
  metadata jsonb not null default '{}'::jsonb,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index lead_activities_lead on public.lead_activities (lead_id, created_at desc);

create or replace function app.add_lead_activity(p_lead uuid, p_kind text, p_body text, p_meta jsonb default '{}'::jsonb)
returns void language sql security definer set search_path = '' as $$
  insert into public.lead_activities (lead_id, kind, body, metadata, actor_id)
  values (p_lead, p_kind, p_body, coalesce(p_meta, '{}'::jsonb), auth.uid());
$$;

create or replace function app.lead_change_activity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    perform app.add_lead_activity(new.id, 'created', null,
      jsonb_build_object('source', new.original_source, 'priority', new.priority));
    return new;
  end if;
  if new.status is distinct from old.status then
    perform app.add_lead_activity(new.id, 'status_change', null,
      jsonb_build_object('from', old.status, 'to', new.status));
  end if;
  if new.owner_id is distinct from old.owner_id then
    perform app.add_lead_activity(new.id, 'assignment', null,
      jsonb_build_object('from', old.owner_id, 'to', new.owner_id));
  end if;
  return new;
end $$;
create trigger leads_activity after insert or update on public.leads
  for each row execute function app.lead_change_activity();

-- ---------------------------------------------------------------- duplicates & merges
create table public.lead_duplicate_suggestions (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  candidate_lead_id uuid not null references public.leads(id) on delete cascade,
  match_reason text not null check (match_reason in ('phone', 'email', 'phone_and_email')),
  status text not null default 'open' check (status in ('open', 'merged', 'dismissed')),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  constraint distinct_pair check (lead_id <> candidate_lead_id)
);
create unique index lead_duplicate_pair on public.lead_duplicate_suggestions
  (least(lead_id, candidate_lead_id), greatest(lead_id, candidate_lead_id));

create or replace function app.suggest_lead_duplicates() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.merged_into_id is not null then
    return new;
  end if;
  insert into public.lead_duplicate_suggestions (lead_id, candidate_lead_id, match_reason)
  select new.id, l.id,
    case
      when l.phone_e164 = new.phone_e164 and lower(l.email) = lower(new.email) then 'phone_and_email'
      when l.phone_e164 = new.phone_e164 then 'phone'
      else 'email'
    end
  from public.leads l
  where l.id <> new.id and l.merged_into_id is null
    and ((new.phone_e164 is not null and l.phone_e164 = new.phone_e164)
      or (new.email is not null and lower(l.email) = lower(new.email)))
  on conflict do nothing;
  return new;
end $$;
create trigger leads_duplicates after insert or update of phone_e164, email on public.leads
  for each row execute function app.suggest_lead_duplicates();

create table public.lead_merges (
  id uuid primary key default gen_random_uuid(),
  survivor_id uuid not null references public.leads(id),
  merged_id uuid not null references public.leads(id),
  merged_by uuid references public.profiles(id) on delete set null,
  merged_at timestamptz not null default now(),
  reason text,
  merged_snapshot jsonb not null
);

-- ---------------------------------------------------------------- calls & follow-ups
create table public.call_logs (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  user_id uuid not null references public.profiles(id),
  phone_dialled text,
  outcome public.call_outcome not null,
  notes text,
  called_at timestamptz not null default now(),
  next_followup_at timestamptz,
  client_request_id text,
  created_at timestamptz not null default now(),
  constraint connected_needs_notes check (outcome not in ('connected', 'interested', 'not_interested') or length(trim(coalesce(notes, ''))) > 0),
  constraint retry_needs_date_and_note check (
    outcome not in ('no_answer', 'switched_off', 'busy')
    or (next_followup_at is not null and length(trim(coalesce(notes, ''))) > 0)),
  constraint callback_needs_date check (outcome <> 'call_back_requested' or next_followup_at is not null)
);
create index call_logs_lead on public.call_logs (lead_id, called_at desc);
create unique index call_logs_idempotency on public.call_logs (user_id, client_request_id) where client_request_id is not null;

create table public.followups (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id) on delete cascade,
  client_id uuid references public.clients(id) on delete cascade,
  assigned_to uuid references public.profiles(id) on delete set null,
  kind text not null default 'call' check (kind in ('call', 'email', 'meeting', 'whatsapp', 'other')),
  due_at timestamptz not null,
  reminder_minutes_before int not null default 30 check (reminder_minutes_before between 0 and 10080),
  note text,
  status text not null default 'open' check (status in ('open', 'completed', 'cancelled')),
  completed_at timestamptz,
  completed_by uuid references public.profiles(id) on delete set null,
  outcome_note text,
  source_call_log_id uuid references public.call_logs(id) on delete set null,
  rescheduled_from_id uuid references public.followups(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint followup_target check (lead_id is not null or client_id is not null),
  constraint completed_fields check ((status = 'completed') = (completed_at is not null))
);
create index followups_due on public.followups (assigned_to, status, due_at);
create index followups_lead on public.followups (lead_id, status);
create trigger followups_updated_at before update on public.followups
  for each row execute function app.set_updated_at();

create or replace function app.refresh_lead_next_followup(p_lead uuid) returns void
language sql security definer set search_path = '' as $$
  update public.leads l set next_followup_at = (
    select min(f.due_at) from public.followups f where f.lead_id = p_lead and f.status = 'open'
  ) where l.id = p_lead;
$$;

create or replace function app.followup_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if coalesce(new.lead_id, old.lead_id) is not null then
    perform app.refresh_lead_next_followup(coalesce(new.lead_id, old.lead_id));
    if tg_op = 'UPDATE' and new.status is distinct from old.status then
      perform app.add_lead_activity(new.lead_id, 'followup', new.outcome_note,
        jsonb_build_object('followup_id', new.id, 'status', new.status));
    end if;
  end if;
  return coalesce(new, old);
end $$;
create trigger followups_changed after insert or update or delete on public.followups
  for each row execute function app.followup_changed();

-- After a call is logged: timeline entry, last activity, follow-up and the
-- matching contact status. A call never qualifies a lead.
create or replace function app.call_logged() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_lead public.leads;
  v_next public.lead_status;
begin
  select * into v_lead from public.leads where id = new.lead_id for update;

  v_next := case
    when new.outcome in ('no_answer', 'switched_off', 'busy') then
      case when v_lead.status = 'new' then 'contact_attempted'::public.lead_status end
    when new.outcome = 'interested' then
      case when v_lead.status in ('new', 'contact_attempted', 'connected', 'nurture') then 'interested'::public.lead_status end
    when new.outcome in ('connected', 'call_back_requested', 'not_interested') then
      case when v_lead.status in ('new', 'contact_attempted') then 'connected'::public.lead_status end
    else null
  end;

  update public.leads set
    last_activity_at = greatest(coalesce(last_activity_at, new.called_at), new.called_at),
    status = coalesce(v_next, status),
    phone_needs_correction = phone_needs_correction or new.outcome = 'wrong_number'
  where id = new.lead_id;

  perform app.add_lead_activity(new.lead_id, 'call', new.notes,
    jsonb_build_object('call_log_id', new.id, 'outcome', new.outcome));

  if new.next_followup_at is not null then
    insert into public.followups (lead_id, assigned_to, kind, due_at, note, source_call_log_id, created_by)
    values (new.lead_id, new.user_id, 'call', new.next_followup_at,
            'Follow-up after call: ' || replace(new.outcome::text, '_', ' '), new.id, new.user_id);
  end if;
  return new;
end $$;
create trigger call_logs_after after insert on public.call_logs
  for each row execute function app.call_logged();

-- ---------------------------------------------------------------- qualification (human only)
create table public.qualification_reviews (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references public.leads(id) on delete cascade,
  reviewer_id uuid not null references public.profiles(id),
  decision text not null check (decision in ('approved', 'rejected', 'needs_more_info', 'reopened')),
  business_fit boolean,
  specific_requirement boolean,
  budget boolean,
  decision_authority boolean,
  timeline boolean,
  genuine_intent boolean,
  next_step boolean,
  criteria_notes jsonb not null default '{}'::jsonb,
  reason text,
  prior_status public.lead_status not null,
  resulting_status public.lead_status not null,
  ai_recommendation jsonb,
  created_at timestamptz not null default now(),
  constraint approval_meets_all_criteria check (
    decision <> 'approved' or (business_fit and specific_requirement and budget and decision_authority
      and timeline and genuine_intent and next_step)),
  constraint reason_for_negative check (decision not in ('rejected', 'reopened', 'needs_more_info') or length(trim(coalesce(reason, ''))) > 0)
);
create index qualification_reviews_lead on public.qualification_reviews (lead_id, created_at desc);

create or replace function public.submit_qualification_review(
  p_lead_id uuid,
  p_decision text,
  p_criteria jsonb,
  p_reason text default null,
  p_criteria_notes jsonb default '{}'::jsonb
) returns public.qualification_reviews
language plpgsql security definer set search_path = '' as $$
declare
  v_lead public.leads;
  v_review public.qualification_reviews;
  v_next public.lead_status;
begin
  if not (app.is_staff() and app.has_permission('leads.qualify')) then
    raise exception 'not authorised to qualify leads' using errcode = '42501';
  end if;
  if p_decision not in ('approved', 'rejected', 'needs_more_info') then
    raise exception 'invalid decision' using errcode = '22023';
  end if;
  select * into v_lead from public.leads where id = p_lead_id for update;
  if v_lead.id is null then
    raise exception 'lead not found' using errcode = 'P0002';
  end if;
  if v_lead.merged_into_id is not null or v_lead.status in ('archived', 'converted') then
    raise exception 'lead is % and cannot be reviewed', v_lead.status using errcode = '22023';
  end if;
  if p_decision = 'approved' and app.requires_qualification(v_lead.status) then
    raise exception 'lead is already qualified' using errcode = '22023';
  end if;

  v_next := case p_decision
    when 'approved' then 'qualified'::public.lead_status
    when 'rejected' then 'lost'::public.lead_status
    else v_lead.status end;

  insert into public.qualification_reviews (
    lead_id, reviewer_id, decision, business_fit, specific_requirement, budget, decision_authority,
    timeline, genuine_intent, next_step, criteria_notes, reason, prior_status, resulting_status)
  values (
    p_lead_id, auth.uid(), p_decision,
    (p_criteria ->> 'business_fit')::boolean, (p_criteria ->> 'specific_requirement')::boolean,
    (p_criteria ->> 'budget')::boolean, (p_criteria ->> 'decision_authority')::boolean,
    (p_criteria ->> 'timeline')::boolean, (p_criteria ->> 'genuine_intent')::boolean,
    (p_criteria ->> 'next_step')::boolean, coalesce(p_criteria_notes, '{}'::jsonb),
    p_reason, v_lead.status, v_next)
  returning * into v_review;

  perform set_config('nexora.qualifying_lead', p_lead_id::text, true);
  if p_decision = 'approved' then
    update public.leads set status = 'qualified', qualified_at = now(), qualified_by = auth.uid(), lost_reason = null
    where id = p_lead_id;
  elsif p_decision = 'rejected' then
    update public.leads set status = 'lost', lost_reason = p_reason where id = p_lead_id;
  end if;
  perform set_config('nexora.qualifying_lead', '', true);

  perform app.add_lead_activity(p_lead_id, 'qualification', p_reason,
    jsonb_build_object('review_id', v_review.id, 'decision', p_decision));
  perform app.log_audit('qualification_' || p_decision, 'leads', p_lead_id::text,
    jsonb_build_object('review_id', v_review.id, 'from', v_lead.status, 'to', v_next));
  return v_review;
end $$;

-- Reopen a lost/archived/nurture lead. History is never erased: a review row
-- records the reopen, and qualification must be approved again.
create or replace function public.reopen_lead(p_lead_id uuid, p_reason text)
returns public.leads
language plpgsql security definer set search_path = '' as $$
declare v_lead public.leads;
begin
  if not (app.is_staff() and app.has_permission('leads.write')) then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  if length(trim(coalesce(p_reason, ''))) = 0 then
    raise exception 'a reason is required' using errcode = '22023';
  end if;
  select * into v_lead from public.leads where id = p_lead_id for update;
  if v_lead.id is null then
    raise exception 'lead not found' using errcode = 'P0002';
  end if;
  if v_lead.status not in ('lost', 'archived', 'nurture') then
    raise exception 'only lost, archived or nurture leads can be reopened' using errcode = '22023';
  end if;
  insert into public.qualification_reviews (lead_id, reviewer_id, decision, reason, prior_status, resulting_status)
  values (p_lead_id, auth.uid(), 'reopened', p_reason, v_lead.status, 'connected');

  perform set_config('nexora.qualifying_lead', p_lead_id::text, true);
  update public.leads set status = 'connected', qualified_at = null, qualified_by = null,
    archived_at = null, lost_reason = null
  where id = p_lead_id returning * into v_lead;
  perform set_config('nexora.qualifying_lead', '', true);

  perform app.add_lead_activity(p_lead_id, 'qualification', p_reason, jsonb_build_object('decision', 'reopened'));
  perform app.log_audit('lead_reopened', 'leads', p_lead_id::text, jsonb_build_object('reason', p_reason));
  return v_lead;
end $$;

-- Human-controlled merge. The merged lead is kept (archived, pointing at the
-- survivor) with a full snapshot; its calls, follow-ups and timeline move to
-- the survivor so both histories stay together. Sources are not overwritten.
create or replace function public.merge_leads(p_survivor_id uuid, p_merged_id uuid, p_reason text default null)
returns public.lead_merges
language plpgsql security definer set search_path = '' as $$
declare
  v_survivor public.leads;
  v_merged public.leads;
  v_merge public.lead_merges;
begin
  if not (app.is_staff() and app.has_permission('leads.merge')) then
    raise exception 'not authorised to merge leads' using errcode = '42501';
  end if;
  if p_survivor_id = p_merged_id then
    raise exception 'cannot merge a lead into itself' using errcode = '22023';
  end if;
  select * into v_survivor from public.leads where id = p_survivor_id for update;
  select * into v_merged from public.leads where id = p_merged_id for update;
  if v_survivor.id is null or v_merged.id is null then
    raise exception 'lead not found' using errcode = 'P0002';
  end if;
  if v_survivor.merged_into_id is not null or v_merged.merged_into_id is not null then
    raise exception 'lead already merged' using errcode = '22023';
  end if;

  insert into public.lead_merges (survivor_id, merged_id, merged_by, reason, merged_snapshot)
  values (p_survivor_id, p_merged_id, auth.uid(), p_reason, to_jsonb(v_merged))
  returning * into v_merge;

  update public.lead_activities set lead_id = p_survivor_id,
    metadata = metadata || jsonb_build_object('merged_from_lead', p_merged_id)
  where lead_id = p_merged_id;
  update public.call_logs set lead_id = p_survivor_id where lead_id = p_merged_id;
  update public.followups set lead_id = p_survivor_id where lead_id = p_merged_id;

  update public.leads set
    phone_e164 = coalesce(phone_e164, v_merged.phone_e164),
    email = coalesce(email, v_merged.email),
    company_name = coalesce(company_name, v_merged.company_name),
    contact_name = coalesce(contact_name, v_merged.contact_name),
    website = coalesce(website, v_merged.website),
    requirement = coalesce(requirement, v_merged.requirement),
    tags = (select array(select distinct unnest(tags || v_merged.tags))),
    last_activity_at = greatest(last_activity_at, v_merged.last_activity_at),
    priority = least(priority, v_merged.priority)
  where id = p_survivor_id;

  update public.leads set merged_into_id = p_survivor_id, status = 'archived', archived_at = now()
  where id = p_merged_id;

  update public.lead_duplicate_suggestions set status = 'merged', reviewed_by = auth.uid(), reviewed_at = now()
  where status = 'open' and ((lead_id = p_survivor_id and candidate_lead_id = p_merged_id)
     or (lead_id = p_merged_id and candidate_lead_id = p_survivor_id));

  perform app.refresh_lead_next_followup(p_survivor_id);
  perform app.add_lead_activity(p_survivor_id, 'merge', p_reason,
    jsonb_build_object('merged_lead_id', p_merged_id, 'merged_source', v_merged.original_source,
      'merged_captured_at', v_merged.captured_at));
  perform app.log_audit('lead_merged', 'leads', p_survivor_id::text,
    jsonb_build_object('merged_lead_id', p_merged_id));
  return v_merge;
end $$;

-- ---------------------------------------------------------------- import staging rows
create table public.lead_import_rows (
  id bigint generated always as identity primary key,
  batch_id uuid not null references public.lead_import_batches(id) on delete cascade,
  row_number int not null,
  raw jsonb not null,
  normalized jsonb,
  errors text[] not null default '{}',
  duplicate_lead_ids uuid[] not null default '{}',
  action text not null default 'create' check (action in ('create', 'update', 'skip')),
  result text check (result in ('created', 'updated', 'skipped', 'error')),
  lead_id uuid references public.leads(id) on delete set null,
  unique (batch_id, row_number)
);

-- ---------------------------------------------------------------- opportunities
create table public.opportunities (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid references public.leads(id) on delete set null,
  client_id uuid references public.clients(id) on delete set null,
  title text not null check (length(trim(title)) between 1 and 200),
  estimated_value numeric(14, 2) check (estimated_value is null or estimated_value >= 0),
  value_is_estimate boolean not null default true,
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  stage text not null default 'discovery'
    check (stage in ('discovery', 'research', 'brd', 'proposal', 'negotiation', 'won', 'lost')),
  expected_close_date date,
  owner_id uuid references public.profiles(id) on delete set null,
  lost_reason text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint opportunity_target check (lead_id is not null or client_id is not null)
);
create trigger opportunities_updated_at before update on public.opportunities
  for each row execute function app.set_updated_at();
create trigger opportunities_audit after insert or update on public.opportunities
  for each row execute function app.audit_row('stage', 'estimated_value', 'owner_id', 'lost_reason');

create or replace function app.guard_opportunity() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.lead_id is not null and not exists (
      select 1 from public.leads l where l.id = new.lead_id and l.qualified_at is not null) then
    raise exception 'an opportunity needs a lead approved by qualification review' using errcode = '23514';
  end if;
  return new;
end $$;
create trigger opportunities_guard before insert or update of lead_id on public.opportunities
  for each row execute function app.guard_opportunity();

-- ---------------------------------------------------------------- RLS
create or replace function app.can_read_lead(p_lead_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and (
    app.has_permission('leads.read_all')
    or (app.has_permission('leads.read_assigned') and exists (
      select 1 from public.leads l where l.id = p_lead_id and (l.owner_id = auth.uid() or l.owner_id is null)))
  )
$$;
create or replace function app.can_write_lead(p_lead_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('leads.write') and app.can_read_lead(p_lead_id)
$$;
grant execute on function app.can_read_lead(uuid), app.can_write_lead(uuid), app.requires_qualification(public.lead_status) to authenticated, service_role;

alter table public.lead_sources enable row level security;
alter table public.lead_import_batches enable row level security;
alter table public.lead_import_rows enable row level security;
alter table public.leads enable row level security;
alter table public.lead_activities enable row level security;
alter table public.lead_duplicate_suggestions enable row level security;
alter table public.lead_merges enable row level security;
alter table public.call_logs enable row level security;
alter table public.followups enable row level security;
alter table public.qualification_reviews enable row level security;
alter table public.opportunities enable row level security;

create policy lead_sources_select on public.lead_sources for select to authenticated using (app.is_staff());
create policy lead_sources_write on public.lead_sources for all to authenticated
  using (app.has_permission('settings.manage')) with check (app.has_permission('settings.manage'));

-- Inline row check (not app.can_read_lead): INSERT ... RETURNING evaluates the
-- select policy before the new row is visible to a helper's own query.
create policy leads_select on public.leads for select to authenticated
  using (app.is_staff() and (app.has_permission('leads.read_all')
    or (app.has_permission('leads.read_assigned') and (owner_id = auth.uid() or owner_id is null))));
create policy leads_insert on public.leads for insert to authenticated
  with check (app.is_staff() and app.has_permission('leads.write')
    and (owner_id is null or owner_id = auth.uid() or app.has_permission('leads.assign')));
create policy leads_update on public.leads for update to authenticated
  using (app.has_permission('leads.write') and app.is_staff() and (app.has_permission('leads.read_all')
    or (app.has_permission('leads.read_assigned') and (owner_id = auth.uid() or owner_id is null))))
  with check (app.has_permission('leads.write')
    and (owner_id is null or owner_id = auth.uid() or app.has_permission('leads.assign')));
-- No delete policy: leads are archived, never deleted through the API.

create policy lead_activities_select on public.lead_activities for select to authenticated using (app.can_read_lead(lead_id));
create policy lead_activities_insert on public.lead_activities for insert to authenticated
  with check (app.can_write_lead(lead_id) and kind = 'note' and actor_id = auth.uid());

create policy dup_select on public.lead_duplicate_suggestions for select to authenticated
  using (app.can_read_lead(lead_id) and app.can_read_lead(candidate_lead_id));
create policy dup_update on public.lead_duplicate_suggestions for update to authenticated
  using (app.has_permission('leads.merge')) with check (app.has_permission('leads.merge'));

create policy lead_merges_select on public.lead_merges for select to authenticated using (app.can_read_lead(survivor_id));

create policy call_logs_select on public.call_logs for select to authenticated using (app.can_read_lead(lead_id));
create policy call_logs_insert on public.call_logs for insert to authenticated
  with check (app.has_permission('calls.write') and app.can_read_lead(lead_id) and user_id = auth.uid());

create policy followups_select on public.followups for select to authenticated
  using (app.is_staff() and (assigned_to = auth.uid()
    or (lead_id is not null and app.can_read_lead(lead_id))
    or (client_id is not null and app.can_read_client(client_id))));
create policy followups_insert on public.followups for insert to authenticated
  with check (app.has_permission('calls.write')
    and ((lead_id is not null and app.can_read_lead(lead_id)) or (client_id is not null and app.can_read_client(client_id))));
create policy followups_update on public.followups for update to authenticated
  using (app.has_permission('calls.write') and (assigned_to = auth.uid()
    or (lead_id is not null and app.can_write_lead(lead_id))
    or (client_id is not null and app.can_read_client(client_id))))
  with check (app.has_permission('calls.write'));

create policy qualification_reviews_select on public.qualification_reviews for select to authenticated
  using (app.can_read_lead(lead_id));
-- Inserts happen only through submit_qualification_review / reopen_lead.

create policy import_batches_rw on public.lead_import_batches for all to authenticated
  using (app.has_permission('leads.import')) with check (app.has_permission('leads.import'));
create policy import_rows_rw on public.lead_import_rows for all to authenticated
  using (app.has_permission('leads.import')) with check (app.has_permission('leads.import'));

create policy opportunities_select on public.opportunities for select to authenticated
  using (app.is_staff() and (app.has_permission('sales.read')
    and (owner_id = auth.uid() or app.has_permission('leads.read_all')
      or (lead_id is not null and app.can_read_lead(lead_id)))));
create policy opportunities_write on public.opportunities for all to authenticated
  using (app.has_permission('sales.write')) with check (app.has_permission('sales.write'));
