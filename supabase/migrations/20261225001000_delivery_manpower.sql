-- Phase 7: delivery and manpower. Tasks with dependencies (generated from service
-- templates), people (salaried and contract), leave, timesheets with approval, and two
-- separate ledgers: delivery hours (approved timesheet hours on client work) and payable
-- hours (contract manpower). Internal costs are restricted to people.costs / pricing.internal
-- and never reach client views.

-- ---------------------------------------------------------------- assignment
-- A project manager (clients.read_assigned) is assigned to a client through the engagements they manage,
-- as well as by being its account manager.
create or replace function app.can_read_client(p_client_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    (app.is_staff() and (
      app.has_permission('clients.read_all')
      or (app.has_permission('clients.read_assigned') and (
        exists (select 1 from public.clients c where c.id = p_client_id and c.account_manager_id = auth.uid())
        or exists (select 1 from public.engagements e where e.client_id = p_client_id and e.manager_id = auth.uid())))
    ))
    or p_client_id = app.current_client_id()
$$;

-- ---------------------------------------------------------------- people
create table public.manpower (
  id uuid primary key default gen_random_uuid(),
  profile_id uuid unique references public.profiles(id) on delete set null,
  full_name text not null check (length(trim(full_name)) between 1 and 200),
  kind text not null check (kind in ('salaried', 'contract')),
  role_label text check (role_label is null or length(trim(role_label)) between 1 and 80),
  skills text[] not null default '{}',
  weekly_capacity_hours numeric(5, 1) not null default 40 check (weekly_capacity_hours between 0 and 80),
  status text not null default 'active' check (status in ('active', 'inactive')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger manpower_updated_at before update on public.manpower for each row execute function app.set_updated_at();
create trigger manpower_audit after insert or update on public.manpower
  for each row execute function app.audit_row('kind', 'role_label', 'weekly_capacity_hours', 'status', 'profile_id');

-- Restricted: cost basis per person.
create table public.manpower_costs (
  manpower_id uuid primary key references public.manpower(id) on delete cascade,
  monthly_cost numeric(12, 2) check (monthly_cost is null or monthly_cost >= 0),            -- salaried: allocated monthly employment cost
  productive_hours_per_month numeric(6, 1) check (productive_hours_per_month is null or productive_hours_per_month > 0),
  hourly_rate numeric(10, 2) check (hourly_rate is null or hourly_rate >= 0),               -- contract: agreed rate
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
create trigger manpower_costs_audit after insert or update on public.manpower_costs
  for each row execute function app.audit_row('monthly_cost', 'productive_hours_per_month', 'hourly_rate');

create table public.leave_records (
  id uuid primary key default gen_random_uuid(),
  manpower_id uuid not null references public.manpower(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  kind text not null check (kind in ('leave', 'sick', 'holiday', 'other')),
  note text,
  status text not null default 'requested' check (status in ('requested', 'approved', 'rejected')),
  decided_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (end_date >= start_date)
);

create or replace function app.my_manpower_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select id from public.manpower where profile_id = auth.uid() and status = 'active'
$$;

-- ---------------------------------------------------------------- tasks
-- Guards run as definer: an assignee must not slip past a check because RLS hides a related row
-- (e.g. a dependency assigned to someone else).
create type public.task_status as enum ('todo', 'in_progress', 'blocked', 'awaiting_client', 'in_review', 'done', 'cancelled');

create table public.tasks (
  id uuid primary key default gen_random_uuid(),
  engagement_id uuid not null references public.engagements(id) on delete restrict,
  deliverable_id uuid references public.deliverables(id) on delete set null,
  generated_key text unique,                       -- idempotent generation from templates
  title text not null check (length(trim(title)) between 1 and 300),
  description text,
  role_label text,
  owner_id uuid references public.profiles(id) on delete set null,
  assignee_id uuid references public.manpower(id) on delete set null,
  priority text not null default 'normal' check (priority in ('low', 'normal', 'high', 'urgent')),
  planned_start date,
  due_date date,
  status public.task_status not null default 'todo',
  blocked_reason text,
  acceptance text,
  planned_hours numeric(7, 2) not null default 0 check (planned_hours >= 0),
  completed_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint blocked_has_reason check (status <> 'blocked' or length(trim(coalesce(blocked_reason, ''))) > 0),
  constraint dates_ok check (planned_start is null or due_date is null or due_date >= planned_start)
);
create index tasks_eng on public.tasks (engagement_id, status);
create index tasks_assignee on public.tasks (assignee_id, status, due_date);
create trigger tasks_updated_at before update on public.tasks for each row execute function app.set_updated_at();
create trigger tasks_audit after insert or update on public.tasks
  for each row execute function app.audit_row('status', 'assignee_id', 'due_date', 'planned_hours');

create table public.task_dependencies (
  task_id uuid not null references public.tasks(id) on delete cascade,
  depends_on_id uuid not null references public.tasks(id) on delete cascade,
  primary key (task_id, depends_on_id),
  check (task_id <> depends_on_id)
);

create or replace function app.can_write_tasks(p_engagement uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and app.has_permission('tasks.write')
     and exists (select 1 from public.engagements e where e.id = p_engagement and app.can_read_client(e.client_id))
$$;

create or replace function app.guard_task() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_eng public.engagement_status; v_open int; v_writer boolean;
begin
  select status into v_eng from public.engagements where id = new.engagement_id;
  if tg_op = 'INSERT' then
    if v_eng not in ('signed', 'payment_condition_met', 'active', 'paused') then
      raise exception 'tasks are added once the engagement is signed' using errcode = '22023';
    end if;
    if new.status not in ('todo') then raise exception 'a task starts as to do' using errcode = '22023'; end if;
    if new.deliverable_id is not null and not exists (select 1 from public.deliverables d where d.id = new.deliverable_id and d.engagement_id = new.engagement_id) then
      raise exception 'the deliverable belongs to another engagement' using errcode = '22023';
    end if;
    return new;
  end if;
  if new.engagement_id is distinct from old.engagement_id then raise exception 'a task cannot move to another engagement' using errcode = '42501'; end if;
  v_writer := app.can_write_tasks(new.engagement_id) or coalesce(current_setting('nexora.task_rpc', true), '') = new.id::text;
  -- The assignee (without tasks.write) may only move status and set a blocked reason.
  if not v_writer then
    if row(new.title, new.description, new.role_label, new.owner_id, new.assignee_id, new.priority, new.planned_start, new.due_date, new.acceptance, new.planned_hours, new.deliverable_id)
       is distinct from row(old.title, old.description, old.role_label, old.owner_id, old.assignee_id, old.priority, old.planned_start, old.due_date, old.acceptance, old.planned_hours, old.deliverable_id) then
      raise exception 'only the project team can change task details' using errcode = '42501';
    end if;
    if old.status in ('done', 'cancelled') or new.status in ('done', 'cancelled') then
      raise exception 'only the project team can close or reopen tasks' using errcode = '42501';
    end if;
  end if;
  if new.status is distinct from old.status then
    if new.status = 'in_progress' then
      if v_eng <> 'active' then raise exception 'work starts when the engagement is active' using errcode = '22023'; end if;
      select count(*) into v_open from public.task_dependencies td join public.tasks t on t.id = td.depends_on_id
       where td.task_id = new.id and t.status not in ('done', 'cancelled');
      if v_open > 0 then raise exception '% task(s) this depends on are not done yet', v_open using errcode = '22023'; end if;
    end if;
    new.completed_at := case when new.status = 'done' then now() else null end;
    if new.status <> 'blocked' then new.blocked_reason := null; end if;
  end if;
  return new;
end $$;
create trigger tasks_guard before insert or update on public.tasks for each row execute function app.guard_task();

create or replace function app.guard_dependency() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (select engagement_id from public.tasks where id = new.task_id) is distinct from (select engagement_id from public.tasks where id = new.depends_on_id) then
    raise exception 'dependencies must be in the same engagement' using errcode = '22023';
  end if;
  if exists (
    with recursive up(id) as (
      select depends_on_id from public.task_dependencies where task_id = new.depends_on_id
      union select td.depends_on_id from public.task_dependencies td join up on td.task_id = up.id)
    select 1 from up where id = new.task_id) then
    raise exception 'that dependency would create a loop' using errcode = '22023';
  end if;
  return new;
end $$;
create trigger task_dependencies_guard before insert on public.task_dependencies for each row execute function app.guard_dependency();

-- Generate tasks from service templates ([{task, role, hours}]):
--   one-time: from the accepted quotation snapshot linked to the engagement (hours × quantity);
--   retainer: for each deliverable of the given period whose commitment names a service (hours per item).
-- Idempotent: running it again adds nothing already generated.
create or replace function public.generate_tasks(p_engagement uuid, p_period uuid default null) returns int
language plpgsql security definer set search_path = '' as $$
declare e public.engagements; v_snap jsonb; it jsonb; t jsonb; i int; j int; n int := 0; d record; v_svc text; v_key text;
begin
  if not app.can_write_tasks(p_engagement) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into e from public.engagements where id = p_engagement;
  if e.status not in ('signed', 'payment_condition_met', 'active', 'paused') then
    raise exception 'tasks are generated once the engagement is signed' using errcode = '22023';
  end if;
  if e.type = 'one_time' then
    select snapshot into v_snap from public.quotations where id = e.quotation_id and status = 'accepted';
    if v_snap is null then raise exception 'link the accepted quotation to generate tasks from its services' using errcode = '22023'; end if;
    i := 0;
    for it in select * from jsonb_array_elements(v_snap->'items') loop
      i := i + 1;
      continue when it->>'service_id' is null;
      select name into v_svc from public.services where id = (it->>'service_id')::uuid;
      j := 0;
      for t in select * from jsonb_array_elements((select task_template from public.services where id = (it->>'service_id')::uuid)) loop
        j := j + 1;
        v_key := 'q:' || p_engagement || ':' || i || ':' || j;
        insert into public.tasks (engagement_id, generated_key, title, role_label, planned_hours, due_date, owner_id, created_by)
        values (p_engagement, v_key, coalesce(v_svc, it->>'name') || ': ' || (t->>'task'), t->>'role',
                coalesce((t->>'hours')::numeric, 0) * coalesce((it->>'quantity')::numeric, 1), e.original_end_date, auth.uid(), auth.uid())
        on conflict (generated_key) do nothing;
        if found then n := n + 1; end if;
      end loop;
    end loop;
  else
    if p_period is null then raise exception 'choose the retainer period' using errcode = '22023'; end if;
    for d in select dl.id, dl.title, coalesce(dl.revised_due_date, dl.original_due_date) as due, c.service_id
               from public.deliverables dl join public.engagement_commitments c on c.id = dl.commitment_id
              where dl.engagement_id = p_engagement and dl.period_id = p_period and c.service_id is not null
                and dl.status not in ('closed', 'cancelled', 'expired', 'carried_forward') loop
      j := 0;
      for t in select * from jsonb_array_elements((select task_template from public.services where id = d.service_id)) loop
        j := j + 1;
        v_key := 'd:' || d.id || ':' || j;
        insert into public.tasks (engagement_id, deliverable_id, generated_key, title, role_label, planned_hours, due_date, owner_id, created_by)
        values (p_engagement, d.id, v_key, d.title || ': ' || (t->>'task'), t->>'role', coalesce((t->>'hours')::numeric, 0), d.due, auth.uid(), auth.uid())
        on conflict (generated_key) do nothing;
        if found then n := n + 1; end if;
      end loop;
    end loop;
  end if;
  perform app.log_audit('tasks_generated', 'engagements', p_engagement::text, jsonb_build_object('count', n, 'period', p_period));
  return n;
end $$;

-- ---------------------------------------------------------------- timesheets
create table public.timesheet_entries (
  id uuid primary key default gen_random_uuid(),
  manpower_id uuid not null references public.manpower(id) on delete restrict,
  work_date date not null,
  hours numeric(4, 2) not null check (hours > 0 and hours <= 16),
  category text not null check (category in ('client_delivery', 'internal', 'sales_support', 'training', 'admin')),
  task_id uuid references public.tasks(id) on delete restrict,
  engagement_id uuid references public.engagements(id) on delete restrict,
  note text,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected')),
  submitted_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  decision_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_work_has_engagement check (category <> 'client_delivery' or engagement_id is not null)
);
create index timesheet_entries_person on public.timesheet_entries (manpower_id, work_date);
create index timesheet_entries_task on public.timesheet_entries (task_id) where status = 'approved';
create trigger timesheet_entries_updated_at before update on public.timesheet_entries for each row execute function app.set_updated_at();
create trigger timesheet_entries_audit after update on public.timesheet_entries
  for each row execute function app.audit_row('status', 'hours', 'decided_by');

create or replace function app.guard_timesheet() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_day numeric; v_rpc boolean := coalesce(current_setting('nexora.timesheet_rpc', true), '') = coalesce(new.id, old.id)::text;
begin
  if tg_op = 'DELETE' then
    if old.status not in ('draft', 'rejected') then raise exception 'only draft or rejected entries can be deleted' using errcode = '42501'; end if;
    return old;
  end if;
  if new.task_id is not null then
    select engagement_id into new.engagement_id from public.tasks where id = new.task_id;
    new.category := 'client_delivery';
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'a timesheet entry starts as a draft' using errcode = '22023'; end if;
  else
    if old.status = 'approved' then raise exception 'approved timesheet entries are locked' using errcode = '42501'; end if;
    if not v_rpc then
      if new.status not in ('draft', 'submitted') or (new.status = 'submitted' and old.status not in ('draft', 'rejected', 'submitted')) then
        raise exception 'timesheets are approved or rejected by an approver' using errcode = '42501';
      end if;
      if old.status = 'submitted' and row(new.work_date, new.hours, new.task_id, new.engagement_id, new.category, new.note) is distinct from row(old.work_date, old.hours, old.task_id, old.engagement_id, old.category, old.note) then
        raise exception 'a submitted entry cannot be edited' using errcode = '42501';
      end if;
      if new.status = 'submitted' and old.status <> 'submitted' then new.submitted_at := now(); new.decided_by := null; new.decided_at := null; end if;
    end if;
  end if;
  select coalesce(sum(hours), 0) into v_day from public.timesheet_entries
   where manpower_id = new.manpower_id and work_date = new.work_date and id <> new.id and status <> 'rejected';
  if v_day + new.hours > 16 then raise exception 'more than 16 hours on % for this person', new.work_date using errcode = '22023'; end if;
  return new;
end $$;
create trigger timesheet_entries_guard before insert or update or delete on public.timesheet_entries
  for each row execute function app.guard_timesheet();

-- Separate ledger of payable hours for contract manpower (restricted).
create table public.payable_hours (
  id uuid primary key default gen_random_uuid(),
  timesheet_entry_id uuid not null unique references public.timesheet_entries(id) on delete restrict,
  manpower_id uuid not null references public.manpower(id) on delete restrict,
  work_date date not null,
  hours numeric(4, 2) not null check (hours >= 0),
  rate numeric(10, 2),                      -- snapshot of the agreed rate when approved; null = rate missing
  amount numeric(12, 2) generated always as (round(hours * rate, 2)) stored,
  status text not null default 'unpaid' check (status in ('unpaid', 'paid')),
  paid_reference text,
  created_at timestamptz not null default now()
);
create trigger payable_hours_audit after insert or update on public.payable_hours
  for each row execute function app.audit_row('hours', 'rate', 'status');

-- Approve or reject. Approvers cannot approve their own time. Payable hours may be lower than
-- worked hours (agreed contract terms), never higher.
create or replace function public.decide_timesheet(p_id uuid, p_approve boolean, p_note text, p_payable_hours numeric default null) returns void
language plpgsql security definer set search_path = '' as $$
declare t public.timesheet_entries; m public.manpower; v_rate numeric;
begin
  if not (app.is_staff() and app.has_permission('timesheets.approve')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into t from public.timesheet_entries where id = p_id for update;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into m from public.manpower where id = t.manpower_id;
  if m.profile_id = auth.uid() then raise exception 'you cannot approve your own time' using errcode = '42501'; end if;
  if t.engagement_id is not null and not exists (select 1 from public.engagements e where e.id = t.engagement_id and app.can_read_client(e.client_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if t.status <> 'submitted' then raise exception 'only submitted entries can be decided' using errcode = '22023'; end if;
  if not p_approve and length(coalesce(trim(p_note), '')) = 0 then raise exception 'say why the entry is rejected' using errcode = '22023'; end if;
  if p_payable_hours is not null and (p_payable_hours < 0 or p_payable_hours > t.hours) then
    raise exception 'payable hours must be between 0 and the hours worked' using errcode = '22023';
  end if;
  perform set_config('nexora.timesheet_rpc', p_id::text, true);
  update public.timesheet_entries set status = case when p_approve then 'approved' else 'rejected' end,
    decided_by = auth.uid(), decided_at = now(), decision_note = nullif(trim(coalesce(p_note, '')), '') where id = p_id;
  perform set_config('nexora.timesheet_rpc', '', true);
  if p_approve and m.kind = 'contract' then
    select hourly_rate into v_rate from public.manpower_costs where manpower_id = m.id;
    insert into public.payable_hours (timesheet_entry_id, manpower_id, work_date, hours, rate)
    values (p_id, m.id, t.work_date, coalesce(p_payable_hours, t.hours), v_rate);
  end if;
end $$;

-- ---------------------------------------------------------------- reports
-- Delivery hours per task (approved only), readable by anyone who can read the task.
create or replace view public.task_hours with (security_invoker = true) as
  select t.id as task_id, t.engagement_id, t.planned_hours,
         coalesce((select sum(te.hours) from public.timesheet_entries te where te.task_id = t.id and te.status = 'approved'), 0) as actual_hours
    from public.tasks t;

-- Restricted internal cost of an engagement: approved delivery hours × each person's cost rate.
create or replace function public.engagement_cost_summary(p_engagement uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v jsonb;
begin
  if not (app.is_staff() and (app.has_permission('people.costs') or app.has_permission('pricing.internal'))) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if not exists (select 1 from public.engagements e where e.id = p_engagement and app.can_read_client(e.client_id)) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  with h as (
    select te.manpower_id, sum(te.hours) as hours from public.timesheet_entries te
     where te.engagement_id = p_engagement and te.status = 'approved' group by te.manpower_id),
  c as (
    select h.manpower_id, m.full_name, m.kind, h.hours,
           case when m.kind = 'contract' then mc.hourly_rate
                when mc.monthly_cost is not null and mc.productive_hours_per_month > 0 then round(mc.monthly_cost / mc.productive_hours_per_month, 2) end as rate
      from h join public.manpower m on m.id = h.manpower_id left join public.manpower_costs mc on mc.manpower_id = m.id)
  select jsonb_build_object(
    'planned_hours', (select coalesce(sum(planned_hours), 0) from public.tasks where engagement_id = p_engagement and status <> 'cancelled'),
    'approved_hours', coalesce((select sum(hours) from c), 0),
    'cost', coalesce((select sum(round(hours * rate, 2)) from c where rate is not null), 0),
    'missing_rates', coalesce((select jsonb_agg(full_name) from c where rate is null), '[]'::jsonb),
    'people', coalesce((select jsonb_agg(jsonb_build_object('name', full_name, 'kind', kind, 'hours', hours, 'rate', rate, 'cost', round(hours * rate, 2)) order by full_name) from c), '[]'::jsonb))
  into v;
  return v;
end $$;

-- An employee's own task list, with the client and engagement names they need (no other engagement data).
create or replace function public.my_tasks() returns table (
  id uuid, title text, status public.task_status, priority text, due_date date, planned_hours numeric, actual_hours numeric,
  blocked_reason text, acceptance text, engagement_title text, client_name text, deliverable_title text)
language sql stable security definer set search_path = '' as $$
  select t.id, t.title, t.status, t.priority, t.due_date, t.planned_hours,
         coalesce((select sum(te.hours) from public.timesheet_entries te where te.task_id = t.id and te.status = 'approved'), 0),
         t.blocked_reason, t.acceptance, e.title, c.display_name, d.title
    from public.tasks t join public.engagements e on e.id = t.engagement_id join public.clients c on c.id = e.client_id
    left join public.deliverables d on d.id = t.deliverable_id
   where t.assignee_id = app.my_manpower_id() and app.is_staff()
   order by t.status in ('done', 'cancelled'), t.due_date nulls last
$$;

-- ---------------------------------------------------------------- RLS
alter table public.manpower enable row level security;
alter table public.manpower_costs enable row level security;
alter table public.leave_records enable row level security;
alter table public.tasks enable row level security;
alter table public.task_dependencies enable row level security;
alter table public.timesheet_entries enable row level security;
alter table public.payable_hours enable row level security;

create policy manpower_select on public.manpower for select to authenticated
  using (app.is_staff() and (app.has_permission('people.read') or app.has_permission('tasks.write') or profile_id = auth.uid()));
create policy manpower_write on public.manpower for all to authenticated
  using (app.is_staff() and app.has_permission('people.write')) with check (app.is_staff() and app.has_permission('people.write'));

create policy manpower_costs_all on public.manpower_costs for all to authenticated
  using (app.is_staff() and app.has_permission('people.costs')) with check (app.is_staff() and app.has_permission('people.costs'));

create policy leave_select on public.leave_records for select to authenticated
  using (app.is_staff() and (app.has_permission('people.read') or manpower_id = app.my_manpower_id()));
create policy leave_insert on public.leave_records for insert to authenticated
  with check (app.is_staff() and status = 'requested' and (manpower_id = app.my_manpower_id() or app.has_permission('people.write')));
create policy leave_update on public.leave_records for update to authenticated
  using (app.is_staff() and app.has_permission('people.write')) with check (app.is_staff() and app.has_permission('people.write'));

create policy tasks_select on public.tasks for select to authenticated
  using (app.is_staff() and (
    (app.has_permission('tasks.read_all') and exists (select 1 from public.engagements e where e.id = engagement_id and app.can_read_client(e.client_id)))
    or (assignee_id is not null and assignee_id = app.my_manpower_id())));
create policy tasks_insert on public.tasks for insert to authenticated
  with check (app.can_write_tasks(engagement_id) and created_by = auth.uid());
create policy tasks_update on public.tasks for update to authenticated
  using (app.can_write_tasks(engagement_id) or (assignee_id is not null and assignee_id = app.my_manpower_id()))
  with check (app.can_write_tasks(engagement_id) or (assignee_id is not null and assignee_id = app.my_manpower_id()));

create policy deps_select on public.task_dependencies for select to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id));
create policy deps_write on public.task_dependencies for all to authenticated
  using (exists (select 1 from public.tasks t where t.id = task_id and app.can_write_tasks(t.engagement_id)))
  with check (exists (select 1 from public.tasks t where t.id = task_id and app.can_write_tasks(t.engagement_id)));

create policy timesheets_select on public.timesheet_entries for select to authenticated
  using (app.is_staff() and (manpower_id = app.my_manpower_id() or app.has_permission('timesheets.approve') or app.has_permission('people.costs')));
create policy timesheets_insert on public.timesheet_entries for insert to authenticated
  with check (app.is_staff() and app.has_permission('timesheets.write_own') and manpower_id = app.my_manpower_id()
    and (task_id is null or exists (select 1 from public.tasks t where t.id = task_id))
    and (task_id is not null or engagement_id is null or app.has_permission('engagements.read')));
create policy timesheets_update on public.timesheet_entries for update to authenticated
  using (app.is_staff() and manpower_id = app.my_manpower_id()) with check (app.is_staff() and manpower_id = app.my_manpower_id());
create policy timesheets_delete on public.timesheet_entries for delete to authenticated
  using (app.is_staff() and manpower_id = app.my_manpower_id());

create policy payable_select on public.payable_hours for select to authenticated
  using (app.is_staff() and app.has_permission('people.costs'));

grant select, insert, update on public.manpower, public.leave_records, public.tasks to authenticated;
grant select, insert, update, delete on public.manpower_costs, public.task_dependencies, public.timesheet_entries to authenticated;
grant select on public.payable_hours, public.task_hours to authenticated;
grant all on public.manpower, public.manpower_costs, public.leave_records, public.tasks, public.task_dependencies,
  public.timesheet_entries, public.payable_hours to service_role;
grant select on public.task_hours to service_role;

revoke execute on function public.generate_tasks(uuid, uuid), public.decide_timesheet(uuid, boolean, text, numeric),
  public.engagement_cost_summary(uuid), public.my_tasks() from public, anon;
grant execute on function public.generate_tasks(uuid, uuid), public.decide_timesheet(uuid, boolean, text, numeric),
  public.engagement_cost_summary(uuid), public.my_tasks() to authenticated, service_role;

-- Project managers record client decisions and close periods on engagements they manage;
-- employees see their own tasks only (tasks.read_assigned, timesheets.write_own already seeded).
