-- Phase 6: engagements. One-time projects and retainers with generated periods,
-- per-period deliverables, explicit client decision windows, delay records,
-- unused-deliverable policy and authorised amendments.

create type public.engagement_type as enum ('one_time', 'retainer');
create type public.engagement_status as enum (
  'draft', 'commercial_review', 'sent', 'signed', 'payment_condition_met', 'active', 'paused', 'completed', 'terminated', 'expired');
create type public.deliverable_status as enum (
  'planned', 'production', 'internal_qa', 'submitted', 'awaiting_client', 'revision', 'approved', 'publishing',
  'delivered', 'closed', 'cancelled', 'expired', 'carried_forward');

create table public.engagements (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  agreement_id uuid references public.agreements(id) on delete restrict,
  quotation_id uuid references public.quotations(id) on delete restrict,
  type public.engagement_type not null,
  title text not null check (length(trim(title)) between 1 and 300),
  status public.engagement_status not null default 'draft',
  scope text, exclusions text, acceptance_criteria text, closure_conditions text,
  start_date date not null,
  original_end_date date not null,            -- one-time: original due date; retainer: contract end
  revised_end_date date,                      -- only through an accepted delay or amendment
  period_frequency text check (period_frequency in ('monthly', 'quarterly', 'custom')),
  custom_period_days int check (custom_period_days between 7 and 366),
  unused_policy text check (unused_policy in ('expire', 'carry_forward', 'require_approval')),
  renewal_rule text, billing_frequency text,
  payment_condition text,                     -- as agreed, e.g. "50% advance before start"
  payment_condition_met_at timestamptz,
  payment_condition_evidence text,
  manager_id uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint dates_ok check (original_end_date >= start_date),
  constraint retainer_rules check (type = 'one_time' or (period_frequency is not null and unused_policy is not null)),
  constraint custom_days check (period_frequency is distinct from 'custom' or custom_period_days is not null)
);
create index engagements_client on public.engagements (client_id);
create trigger engagements_updated_at before update on public.engagements for each row execute function app.set_updated_at();
create trigger engagements_audit after insert or update on public.engagements
  for each row execute function app.audit_row('status', 'revised_end_date', 'unused_policy', 'payment_condition_met_at', 'manager_id');

create table public.engagement_commitments (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  service_id uuid references public.services(id) on delete set null,
  name text not null check (length(trim(name)) between 1 and 200),
  kind text not null default 'digital_content' check (kind in ('digital_content', 'reel', 'strategy', 'report', 'print', 'shoot', 'web_update', 'other')),
  quantity int not null check (quantity between 1 and 500),
  -- when each item is due inside a period: days from period start (calendar
  -- before publishing), or days after period end (reports)
  due_anchor text not null default 'spread' check (due_anchor in ('spread', 'period_start', 'period_end')),
  due_offset_days int not null default 0 check (due_offset_days between -60 and 60),
  review_days int not null default 2 check (review_days between 0 and 30),
  position int not null default 0
);
create index engagement_commitments_eng on public.engagement_commitments (engagement_id);

create table public.retainer_periods (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete restrict,
  seq int not null,
  start_date date not null,
  end_date date not null,
  status text not null default 'planned' check (status in ('planned', 'active', 'closed')),
  closed_at timestamptz, closed_by uuid references public.profiles(id) on delete set null,
  unique (engagement_id, seq),
  check (end_date >= start_date)
);

create table public.deliverables (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete restrict,
  period_id uuid references public.retainer_periods(id) on delete restrict,
  commitment_id uuid references public.engagement_commitments(id) on delete set null,
  carried_from_id uuid references public.deliverables(id) on delete set null,
  title text not null check (length(trim(title)) between 1 and 300),
  kind text not null default 'digital_content',
  acceptance text,
  status public.deliverable_status not null default 'planned',
  original_due_date date,
  revised_due_date date,
  review_days int not null default 2,
  submitted_at timestamptz,
  client_decision_due date,
  approved_at timestamptz,
  delivered_at timestamptz,
  revision_count int not null default 0,
  last_client_note text,
  assignee_id uuid references public.profiles(id) on delete set null,
  client_visible boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index deliverables_eng on public.deliverables (engagement_id, period_id, status);
create trigger deliverables_updated_at before update on public.deliverables for each row execute function app.set_updated_at();
create trigger deliverables_audit after update on public.deliverables
  for each row execute function app.audit_row('status', 'revised_due_date', 'assignee_id');

-- Long-lead print/production stages.
create table public.production_stages (
  id uuid primary key default gen_random_uuid(),
  deliverable_id uuid not null references public.deliverables(id) on delete cascade,
  stage text not null check (stage in ('brief_assets', 'design', 'internal_qa', 'client_review', 'revisions', 'final_approval', 'vendor_production', 'delivery')),
  position int not null,
  planned_date date,
  done_at timestamptz,
  done_by uuid references public.profiles(id) on delete set null,
  unique (deliverable_id, stage)
);

create table public.delay_records (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete restrict,
  deliverable_id uuid references public.deliverables(id) on delete restrict,
  cause text not null check (cause in ('client_approval_late', 'client_inputs_late', 'internal', 'vendor', 'other')),
  days_late int not null check (days_late >= 0),
  description text not null,
  proposed_new_date date,
  status text not null default 'proposed' check (status in ('proposed', 'accepted', 'rejected')),
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index delay_records_eng on public.delay_records (engagement_id);
create trigger delay_records_audit after insert or update on public.delay_records
  for each row execute function app.audit_row('cause', 'days_late', 'status', 'proposed_new_date');

create table public.engagement_amendments (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete restrict,
  kind text not null check (kind in ('pause', 'resume', 'renewal', 'termination', 'date_change')),
  reason text not null check (length(trim(reason)) >= 5),
  effective_date date not null,
  new_end_date date,
  evidence text,
  approved_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create trigger engagement_amendments_immutable before update or delete on public.engagement_amendments
  for each row execute function app.forbid_change();

-- ---------------------------------------------------------------- guards
create or replace function app.guard_engagement() returns trigger
language plpgsql set search_path = '' as $$
declare v_rpc text := coalesce(current_setting('nexora.engagement_rpc', true), '');
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.payment_condition_met_at is not null or new.revised_end_date is not null then
      raise exception 'a new engagement starts as a draft' using errcode = '42501';
    end if;
    return new;
  end if;
  if v_rpc = new.id::text then return new; end if;
  -- outside the RPCs: status moves only along the commercial path; terms lock once signed
  if new.status is distinct from old.status and not (
       (old.status = 'draft' and new.status = 'commercial_review')
    or (old.status = 'commercial_review' and new.status in ('draft', 'sent'))
    or (old.status = 'sent' and new.status = 'draft')) then
    raise exception 'engagement status % → % needs the proper action', old.status, new.status using errcode = '42501';
  end if;
  if old.status not in ('draft', 'commercial_review') and (
       new.type is distinct from old.type or new.start_date is distinct from old.start_date
    or new.original_end_date is distinct from old.original_end_date or new.period_frequency is distinct from old.period_frequency
    or new.custom_period_days is distinct from old.custom_period_days or new.unused_policy is distinct from old.unused_policy
    or new.payment_condition is distinct from old.payment_condition or new.scope is distinct from old.scope
    or new.exclusions is distinct from old.exclusions or new.renewal_rule is distinct from old.renewal_rule
    or new.billing_frequency is distinct from old.billing_frequency or new.client_id is distinct from old.client_id
    or new.revised_end_date is distinct from old.revised_end_date or new.payment_condition_met_at is distinct from old.payment_condition_met_at) then
    raise exception 'engagement terms are locked; use an amendment' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger engagements_guard before insert or update on public.engagements
  for each row execute function app.guard_engagement();

create or replace function app.guard_commitment() returns trigger
language plpgsql set search_path = '' as $$
declare v_status public.engagement_status;
begin
  select status into v_status from public.engagements where id = coalesce(new.engagement_id, old.engagement_id);
  if v_status not in ('draft', 'commercial_review') then
    raise exception 'commitments are locked once the engagement is sent; use an amendment' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger engagement_commitments_guard before insert or update or delete on public.engagement_commitments
  for each row execute function app.guard_commitment();

-- Deliverable state machine (spec §9). Client decisions go through client_decide_deliverable.
create or replace function app.deliverable_next_ok(p_from public.deliverable_status, p_to public.deliverable_status) returns boolean
language sql immutable as $$
  select (p_from, p_to) in (
    ('planned', 'production'), ('production', 'internal_qa'), ('internal_qa', 'production'), ('internal_qa', 'submitted'),
    ('submitted', 'awaiting_client'), ('awaiting_client', 'revision'), ('awaiting_client', 'approved'),
    ('revision', 'production'), ('revision', 'internal_qa'), ('approved', 'publishing'), ('approved', 'delivered'),
    ('publishing', 'delivered'), ('delivered', 'closed'))
$$;

create or replace function app.guard_deliverable() returns trigger
language plpgsql set search_path = '' as $$
declare v_rpc text := coalesce(current_setting('nexora.deliverable_rpc', true), ''); v_late int;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'planned' and v_rpc <> 'generate' then raise exception 'a deliverable starts as planned' using errcode = '42501'; end if;
    return new;
  end if;
  if new.original_due_date is distinct from old.original_due_date and old.original_due_date is not null then
    raise exception 'the original due date is kept; set a revised date instead' using errcode = '42501';
  end if;
  if old.status in ('closed', 'cancelled', 'expired', 'carried_forward') and v_rpc = '' then
    raise exception 'this deliverable is closed' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if v_rpc = '' and not app.deliverable_next_ok(old.status, new.status) then
      raise exception 'deliverable status % → % is not allowed', old.status, new.status using errcode = '42501';
    end if;
    if v_rpc = '' and old.status = 'awaiting_client' then
      raise exception 'client decisions are recorded with client_decide_deliverable' using errcode = '42501';
    end if;
    if new.status = 'submitted' then new.submitted_at := now(); end if;
    if new.status = 'awaiting_client' then
      new.client_decision_due := (now() at time zone 'Asia/Kolkata')::date + new.review_days;
    end if;
    if new.status = 'delivered' then new.delivered_at := now(); end if;
  end if;
  return new;
end $$;
create trigger deliverables_guard before insert or update on public.deliverables
  for each row execute function app.guard_deliverable();

create or replace function app.deliverable_stages() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'print' then
    insert into public.production_stages (deliverable_id, stage, position)
    select new.id, s, i from unnest(array['brief_assets','design','internal_qa','client_review','revisions','final_approval','vendor_production','delivery']) with ordinality t(s, i);
  end if;
  return null;
end $$;
create trigger deliverables_stages after insert on public.deliverables for each row execute function app.deliverable_stages();

-- ---------------------------------------------------------------- RPCs
create or replace function app.can_manage_engagement(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and app.has_permission('engagements.write')
     and exists (select 1 from public.engagements e where e.id = p_id and app.can_read_client(e.client_id))
$$;

-- Mark the engagement signed: needs a signed agreement for the same client.
create or replace function public.mark_engagement_signed(p_id uuid, p_agreement_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.engagements;
begin
  select * into e from public.engagements where id = p_id for update;
  if not found or not app.can_manage_engagement(p_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status not in ('sent', 'commercial_review') then raise exception 'only a reviewed or sent engagement can be marked signed' using errcode = '22023'; end if;
  if not exists (select 1 from public.agreements a where a.id = p_agreement_id and a.client_id = e.client_id and a.status = 'signed') then
    raise exception 'link a signed agreement of this client' using errcode = '22023';
  end if;
  if e.type = 'retainer' and not exists (select 1 from public.engagement_commitments where engagement_id = p_id) then
    raise exception 'a retainer needs its per-period commitments first' using errcode = '22023';
  end if;
  perform set_config('nexora.engagement_rpc', p_id::text, true);
  update public.engagements set status = 'signed', agreement_id = p_agreement_id where id = p_id;
  perform set_config('nexora.engagement_rpc', '', true);
  perform app.log_audit('engagement_signed', 'engagements', p_id::text, jsonb_build_object('agreement_id', p_agreement_id));
end $$;

-- A person confirms the agreed payment condition (e.g. advance received). Finance links the payment in Phase 8.
create or replace function public.confirm_payment_condition(p_id uuid, p_evidence text) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.engagements;
begin
  if not (app.has_permission('engagements.approve') or app.has_permission('finance.write')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into e from public.engagements where id = p_id for update;
  if not found or not app.can_read_client(e.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'signed' then raise exception 'the engagement must be signed first' using errcode = '22023'; end if;
  if length(coalesce(trim(p_evidence), '')) < 5 then raise exception 'record how the condition was met (payment reference, date)' using errcode = '22023'; end if;
  perform set_config('nexora.engagement_rpc', p_id::text, true);
  update public.engagements set status = 'payment_condition_met', payment_condition_met_at = now(), payment_condition_evidence = p_evidence where id = p_id;
  perform set_config('nexora.engagement_rpc', '', true);
  perform app.log_audit('engagement_payment_condition_met', 'engagements', p_id::text, jsonb_build_object('evidence', p_evidence));
end $$;

-- Period boundaries for a retainer.
create or replace function app.period_end(p_start date, p_freq text, p_days int) returns date
language sql immutable as $$
  select case p_freq when 'monthly' then (p_start + interval '1 month')::date - 1
                     when 'quarterly' then (p_start + interval '3 months')::date - 1
                     else p_start + p_days - 1 end
$$;

-- Create one period and its deliverables from the commitments.
create or replace function app.create_period(p_eng uuid, p_seq int, p_start date, p_end date) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_period uuid; c record; i int; v_len int := p_end - p_start + 1; v_due date;
begin
  insert into public.retainer_periods (engagement_id, seq, start_date, end_date) values (p_eng, p_seq, p_start, p_end) returning id into v_period;
  for c in select * from public.engagement_commitments where engagement_id = p_eng order by position, name loop
    for i in 1..c.quantity loop
      v_due := case c.due_anchor
        when 'period_start' then p_start + c.due_offset_days
        when 'period_end' then p_end + c.due_offset_days
        else p_start + greatest(0, ((v_len * i) / (c.quantity + 1)) - 1) end;
      perform set_config('nexora.deliverable_rpc', 'generate', true);
      insert into public.deliverables (engagement_id, period_id, commitment_id, title, kind, original_due_date, review_days)
      values (p_eng, v_period, c.id, case when c.quantity > 1 then c.name || ' ' || i || '/' || c.quantity else c.name end, c.kind, v_due, c.review_days);
      perform set_config('nexora.deliverable_rpc', '', true);
    end loop;
  end loop;
  return v_period;
end $$;

-- Activate: payment condition met → active; a retainer gets every period inside the contract term.
create or replace function public.activate_engagement(p_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare e public.engagements; v_start date; v_end date; v_seq int := 0;
begin
  select * into e from public.engagements where id = p_id for update;
  if not found or not app.can_manage_engagement(p_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status <> 'payment_condition_met' then raise exception 'the agreed payment condition must be confirmed first' using errcode = '22023'; end if;
  if e.type = 'retainer' then
    v_start := e.start_date;
    while v_start <= e.original_end_date loop
      v_end := least(app.period_end(v_start, e.period_frequency, e.custom_period_days), e.original_end_date);
      v_seq := v_seq + 1;
      perform app.create_period(p_id, v_seq, v_start, v_end);
      v_start := v_end + 1;
    end loop;
    update public.retainer_periods set status = 'active' where engagement_id = p_id and seq = 1;
  end if;
  perform set_config('nexora.engagement_rpc', p_id::text, true);
  update public.engagements set status = 'active' where id = p_id;
  perform set_config('nexora.engagement_rpc', '', true);
  perform app.log_audit('engagement_activated', 'engagements', p_id::text, jsonb_build_object('periods', v_seq));
  return v_seq;
end $$;

-- Client (or staff recording the client's decision with evidence) approves or asks for a revision.
-- A late decision creates a delay record with a proposed impact; contract dates are never rewritten.
create or replace function public.client_decide_deliverable(p_id uuid, p_approve boolean, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.deliverables; e public.engagements; v_late int;
begin
  select * into d from public.deliverables where id = p_id for update;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into e from public.engagements where id = d.engagement_id;
  if not ((e.client_id = app.current_client_id() and d.client_visible) or app.can_manage_engagement(e.id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if d.status <> 'awaiting_client' then raise exception 'this deliverable is not waiting for a client decision' using errcode = '22023'; end if;
  if not p_approve and length(coalesce(trim(p_note), '')) = 0 then raise exception 'say what should change' using errcode = '22023'; end if;
  if app.is_staff() and length(coalesce(trim(p_note), '')) < 5 then
    raise exception 'note how the client gave this decision (email, call, date)' using errcode = '22023';
  end if;
  perform set_config('nexora.deliverable_rpc', 'decide', true);
  update public.deliverables set status = case when p_approve then 'approved'::public.deliverable_status else 'revision'::public.deliverable_status end,
    approved_at = case when p_approve then now() else approved_at end,
    revision_count = revision_count + case when p_approve then 0 else 1 end,
    last_client_note = p_note where id = p_id;
  perform set_config('nexora.deliverable_rpc', '', true);
  v_late := (now() at time zone 'Asia/Kolkata')::date - d.client_decision_due;
  if v_late > 0 then
    insert into public.delay_records (engagement_id, deliverable_id, cause, days_late, description, proposed_new_date, created_by)
    values (e.id, d.id, 'client_approval_late', v_late,
            'Client decision on "' || d.title || '" arrived ' || v_late || ' day(s) after the review window.',
            coalesce(d.revised_due_date, d.original_due_date) + v_late, auth.uid());
  end if;
  perform app.log_audit(case when p_approve then 'deliverable_client_approved' else 'deliverable_revision_requested' end,
    'deliverables', p_id::text, jsonb_build_object('note', p_note, 'late_days', greatest(v_late, 0), 'by_client', not app.is_staff()));
end $$;

-- Accepting a proposed delay revises the deliverable's date (original kept). Needs engagements.approve.
create or replace function public.decide_delay(p_id uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.delay_records;
begin
  if not app.has_permission('engagements.approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into r from public.delay_records where id = p_id for update;
  if not found or not app.can_manage_engagement(r.engagement_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.status <> 'proposed' then raise exception 'already decided' using errcode = '22023'; end if;
  update public.delay_records set status = case when p_accept then 'accepted' else 'rejected' end, decided_by = auth.uid(), decided_at = now() where id = p_id;
  if p_accept and r.deliverable_id is not null and r.proposed_new_date is not null then
    perform set_config('nexora.deliverable_rpc', 'delay', true);
    update public.deliverables set revised_due_date = r.proposed_new_date where id = r.deliverable_id;
    perform set_config('nexora.deliverable_rpc', '', true);
  end if;
end $$;

-- Pause / resume / renewal / termination / end-date change need an authorised amendment.
create or replace function public.amend_engagement(p_id uuid, p_kind text, p_reason text, p_effective date, p_new_end date, p_evidence text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.engagements; v_id uuid; v_status public.engagement_status; v_seq int; v_start date; v_end date;
begin
  if not app.has_permission('engagements.approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into e from public.engagements where id = p_id for update;
  if not found or not app.can_read_client(e.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  v_status := case p_kind
    when 'pause' then case when e.status = 'active' then 'paused'::public.engagement_status end
    when 'resume' then case when e.status = 'paused' then 'active'::public.engagement_status end
    when 'termination' then case when e.status in ('active', 'paused') then 'terminated'::public.engagement_status end
    when 'renewal' then case when e.status in ('active', 'expired', 'completed') and e.type = 'retainer' then 'active'::public.engagement_status end
    when 'date_change' then case when e.status in ('active', 'paused') then e.status end
  end;
  if v_status is null then raise exception '% is not possible while the engagement is %', p_kind, e.status using errcode = '22023'; end if;
  if p_kind in ('renewal', 'date_change') and (p_new_end is null or p_new_end <= coalesce(e.revised_end_date, e.original_end_date) and p_kind = 'renewal') then
    raise exception 'give the new end date' using errcode = '22023';
  end if;
  insert into public.engagement_amendments (engagement_id, kind, reason, effective_date, new_end_date, evidence, approved_by)
  values (p_id, p_kind, p_reason, p_effective, p_new_end, p_evidence, auth.uid()) returning id into v_id;
  perform set_config('nexora.engagement_rpc', p_id::text, true);
  update public.engagements set status = v_status,
    revised_end_date = case when p_kind in ('renewal', 'date_change') then p_new_end else revised_end_date end where id = p_id;
  perform set_config('nexora.engagement_rpc', '', true);
  -- Renewal of a retainer adds the new periods.
  if p_kind = 'renewal' then
    select coalesce(max(seq), 0), max(end_date) + 1 into v_seq, v_start from public.retainer_periods where engagement_id = p_id;
    while v_start <= p_new_end loop
      v_end := least(app.period_end(v_start, e.period_frequency, e.custom_period_days), p_new_end);
      v_seq := v_seq + 1;
      perform app.create_period(p_id, v_seq, v_start, v_end);
      v_start := v_end + 1;
    end loop;
  end if;
  perform app.log_audit('engagement_' || p_kind, 'engagements', p_id::text, jsonb_build_object('amendment_id', v_id, 'reason', p_reason, 'new_end', p_new_end));
  return v_id;
end $$;

-- Close a retainer period and apply the agreed unused-deliverable policy.
-- require_approval: closing is refused while any item is unresolved.
create or replace function public.close_retainer_period(p_period_id uuid) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare p public.retainer_periods; e public.engagements; v_next uuid; v_open int; v_moved int := 0; v_expired int := 0; d record;
begin
  select * into p from public.retainer_periods where id = p_period_id for update;
  if not found or not app.can_manage_engagement(p.engagement_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p.status = 'closed' then raise exception 'already closed' using errcode = '22023'; end if;
  select * into e from public.engagements where id = p.engagement_id;
  select count(*) into v_open from public.deliverables where period_id = p.id
    and status not in ('delivered', 'closed', 'cancelled', 'expired', 'carried_forward');
  if v_open > 0 and e.unused_policy = 'require_approval' then
    raise exception '% deliverable(s) are not delivered; an approver must decide each one (expire or carry forward) first', v_open using errcode = '22023';
  end if;
  select id into v_next from public.retainer_periods where engagement_id = p.engagement_id and seq = p.seq + 1;
  perform set_config('nexora.deliverable_rpc', 'close', true);
  for d in select * from public.deliverables where period_id = p.id and status in ('planned', 'production', 'internal_qa', 'revision') loop
    if e.unused_policy = 'carry_forward' and v_next is not null then
      update public.deliverables set status = 'carried_forward' where id = d.id;
      insert into public.deliverables (engagement_id, period_id, commitment_id, carried_from_id, title, kind, original_due_date, review_days)
      select d.engagement_id, v_next, d.commitment_id, d.id, d.title || ' (carried forward)', d.kind, np.end_date, d.review_days
        from public.retainer_periods np where np.id = v_next;
      v_moved := v_moved + 1;
    else
      update public.deliverables set status = 'expired' where id = d.id;
      v_expired := v_expired + 1;
    end if;
  end loop;
  perform set_config('nexora.deliverable_rpc', '', true);
  update public.retainer_periods set status = 'closed', closed_at = now(), closed_by = auth.uid() where id = p.id;
  if v_next is not null then update public.retainer_periods set status = 'active' where id = v_next and status = 'planned'; end if;
  perform app.log_audit('retainer_period_closed', 'engagements', p.engagement_id::text,
    jsonb_build_object('period', p.seq, 'carried_forward', v_moved, 'expired', v_expired, 'in_review', v_open - v_moved - v_expired));
  return jsonb_build_object('carried_forward', v_moved, 'expired', v_expired);
end $$;

-- Under require_approval an approver decides each unfinished item.
create or replace function public.resolve_unused_deliverable(p_id uuid, p_action text) returns void
language plpgsql security definer set search_path = '' as $$
declare d public.deliverables; v_next uuid;
begin
  if not app.has_permission('engagements.approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into d from public.deliverables where id = p_id for update;
  if not found or not app.can_manage_engagement(d.engagement_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if d.status not in ('planned', 'production', 'internal_qa', 'revision', 'submitted', 'awaiting_client', 'approved', 'publishing') then raise exception 'nothing to resolve' using errcode = '22023'; end if;
  if p_action not in ('expire', 'carry_forward') then raise exception 'unknown action' using errcode = '22023'; end if;
  perform set_config('nexora.deliverable_rpc', 'resolve', true);
  if p_action = 'carry_forward' then
    select np.id into v_next from public.retainer_periods cp join public.retainer_periods np on np.engagement_id = cp.engagement_id and np.seq = cp.seq + 1 where cp.id = d.period_id;
    if v_next is null then raise exception 'there is no next period to carry into' using errcode = '22023'; end if;
    update public.deliverables set status = 'carried_forward' where id = d.id;
    insert into public.deliverables (engagement_id, period_id, commitment_id, carried_from_id, title, kind, original_due_date, review_days)
    select d.engagement_id, v_next, d.commitment_id, d.id, d.title || ' (carried forward)', d.kind, np.end_date, d.review_days from public.retainer_periods np where np.id = v_next;
  else
    update public.deliverables set status = 'expired' where id = d.id;
  end if;
  perform set_config('nexora.deliverable_rpc', '', true);
  perform app.log_audit('deliverable_' || p_action, 'deliverables', p_id::text, '{}'::jsonb);
end $$;

-- ---------------------------------------------------------------- permissions and RLS
insert into public.role_permissions (role, permission)
select r::public.app_role, p from (values
  ('super_admin', 'engagements.read'), ('super_admin', 'engagements.write'), ('super_admin', 'engagements.approve'),
  ('admin', 'engagements.read'), ('admin', 'engagements.write'), ('admin', 'engagements.approve'),
  ('project_manager', 'engagements.read'), ('project_manager', 'engagements.write'),
  ('business_development', 'engagements.read'),
  ('finance', 'engagements.read')
) v(r, p) on conflict do nothing;

alter table public.engagements enable row level security;
alter table public.engagement_commitments enable row level security;
alter table public.retainer_periods enable row level security;
alter table public.deliverables enable row level security;
alter table public.production_stages enable row level security;
alter table public.delay_records enable row level security;
alter table public.engagement_amendments enable row level security;

create or replace function app.can_read_engagement(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.engagements e where e.id = p_id and (
    (app.is_staff() and app.has_permission('engagements.read') and app.can_read_client(e.client_id))
    or (e.client_id = app.current_client_id() and e.status not in ('draft', 'commercial_review'))))
$$;

create policy engagements_select on public.engagements for select to authenticated
  using ((app.is_staff() and app.has_permission('engagements.read') and app.can_read_client(client_id))
         or (client_id = app.current_client_id() and status not in ('draft', 'commercial_review')));
create policy engagements_insert on public.engagements for insert to authenticated
  with check (app.is_staff() and app.has_permission('engagements.write') and app.can_read_client(client_id) and created_by = auth.uid());
create policy engagements_update on public.engagements for update to authenticated
  using (app.can_manage_engagement(id)) with check (app.can_manage_engagement(id));

create policy commitments_select on public.engagement_commitments for select to authenticated using (app.can_read_engagement(engagement_id));
create policy commitments_write on public.engagement_commitments for all to authenticated
  using (app.can_manage_engagement(engagement_id)) with check (app.can_manage_engagement(engagement_id));

create policy periods_select on public.retainer_periods for select to authenticated using (app.can_read_engagement(engagement_id));

create policy deliverables_select on public.deliverables for select to authenticated
  using (app.can_read_engagement(engagement_id) and (app.is_staff() or client_visible));
create policy deliverables_insert on public.deliverables for insert to authenticated
  with check (app.can_manage_engagement(engagement_id) and exists (select 1 from public.engagements e where e.id = engagement_id and e.type = 'one_time'));
create policy deliverables_update on public.deliverables for update to authenticated
  using (app.can_manage_engagement(engagement_id)) with check (app.can_manage_engagement(engagement_id));

create policy stages_select on public.production_stages for select to authenticated
  using (exists (select 1 from public.deliverables d where d.id = deliverable_id and app.can_read_engagement(d.engagement_id) and app.is_staff()));
create policy stages_update on public.production_stages for update to authenticated
  using (exists (select 1 from public.deliverables d where d.id = deliverable_id and app.can_manage_engagement(d.engagement_id)))
  with check (true);

create policy delays_select on public.delay_records for select to authenticated using (app.can_read_engagement(engagement_id) and app.is_staff());
create policy delays_insert on public.delay_records for insert to authenticated
  with check (app.can_manage_engagement(engagement_id) and status = 'proposed' and created_by = auth.uid());

create policy amendments_select on public.engagement_amendments for select to authenticated using (app.can_read_engagement(engagement_id) and app.is_staff());

grant select, insert, update on public.engagements, public.deliverables to authenticated;
grant select, insert, update, delete on public.engagement_commitments to authenticated;
grant select on public.retainer_periods, public.engagement_amendments to authenticated;
grant select, update on public.production_stages to authenticated;
grant select, insert on public.delay_records to authenticated;
grant all on public.engagements, public.engagement_commitments, public.retainer_periods, public.deliverables,
  public.production_stages, public.delay_records, public.engagement_amendments to service_role;

revoke execute on function public.mark_engagement_signed(uuid, uuid), public.confirm_payment_condition(uuid, text),
  public.activate_engagement(uuid), public.client_decide_deliverable(uuid, boolean, text), public.decide_delay(uuid, boolean),
  public.amend_engagement(uuid, text, text, date, date, text), public.close_retainer_period(uuid),
  public.resolve_unused_deliverable(uuid, text), app.create_period(uuid, int, date, date) from public, anon;
grant execute on function public.mark_engagement_signed(uuid, uuid), public.confirm_payment_condition(uuid, text),
  public.activate_engagement(uuid), public.client_decide_deliverable(uuid, boolean, text), public.decide_delay(uuid, boolean),
  public.amend_engagement(uuid, text, text, date, date, text), public.close_retainer_period(uuid),
  public.resolve_unused_deliverable(uuid, text) to authenticated, service_role;
revoke execute on function app.create_period(uuid, int, date, date) from authenticated;
