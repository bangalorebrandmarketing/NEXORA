-- Phase 4: discovery, research, BRD versions, service catalogue, internal
-- costing, quotations with approval and immutable acceptance snapshots.
-- Internal costs live in separate tables readable only with pricing.internal.

-- Company profile used on generated documents. Empty fields are omitted from
-- documents; nothing is invented (no address, tax id or bank details by default).
create table public.org_profile (
  id boolean primary key default true check (id),
  legal_name text not null default 'Bangalore Brand Marketing',
  brand_name text not null default 'Bangalore Brand Marketing',
  tagline text,
  phone text,
  email text,
  website text,
  address text,
  tax_id_label text,
  tax_id text,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);
insert into public.org_profile (id) values (true) on conflict do nothing;

-- Opportunity access ------------------------------------------------------
create or replace function app.can_read_opportunity(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and app.has_permission('sales.read') and exists (
    select 1 from public.opportunities o where o.id = p_id and (
      o.owner_id = auth.uid() or app.has_permission('leads.read_all')
      or (o.lead_id is not null and app.can_read_lead(o.lead_id))))
$$;
create or replace function app.can_write_opportunity(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.has_permission('sales.write') and app.can_read_opportunity(p_id)
$$;
grant execute on function app.can_read_opportunity(uuid), app.can_write_opportunity(uuid) to authenticated, service_role;

-- Tighten opportunity writes to opportunities the user can see.
drop policy opportunities_write on public.opportunities;
create policy opportunities_insert on public.opportunities for insert to authenticated
  with check (app.has_permission('sales.write') and (lead_id is null or app.can_read_lead(lead_id)));
create policy opportunities_update on public.opportunities for update to authenticated
  using (app.has_permission('sales.write') and (owner_id = auth.uid() or app.has_permission('leads.read_all')
    or (lead_id is not null and app.can_read_lead(lead_id))))
  with check (app.has_permission('sales.write'));
create trigger audit_opportunities after insert or update on public.opportunities
  for each row execute function app.audit_row('title', 'stage', 'owner_id', 'estimated_value', 'lost_reason');

-- Discovery ---------------------------------------------------------------
create table public.discovery_records (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities(id) on delete cascade,
  title text not null check (length(trim(title)) between 1 and 200),
  meeting_at timestamptz,
  timezone text not null default 'Asia/Kolkata',
  attendees jsonb not null default '[]'::jsonb check (jsonb_typeof(attendees) = 'array'),
  organiser_id uuid references public.profiles(id) on delete set null,
  meet_url text check (meet_url is null or meet_url ~* '^https://'),
  notes text,
  questions text,
  actions text,
  next_steps text,
  recording_consent boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Research: verified facts need a source; AI hypotheses are labelled as such.
create table public.research_records (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities(id) on delete cascade,
  industry text, business_model text, audience text, geography text,
  competitors text, web_presence text, challenges text,
  reviewer_id uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.research_facts (
  id uuid primary key default gen_random_uuid(),
  research_id uuid not null references public.research_records(id) on delete cascade,
  statement text not null check (length(trim(statement)) between 1 and 2000),
  kind text not null check (kind in ('verified', 'hypothesis')),
  source_url text check (source_url is null or source_url ~* '^https?://'),
  source_note text,
  ai_generated boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  constraint verified_needs_source check (kind <> 'verified' or coalesce(source_url, source_note) is not null),
  constraint ai_is_hypothesis check (not ai_generated or kind = 'hypothesis')
);

-- BRD versions ------------------------------------------------------------
create table public.brd_versions (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities(id) on delete cascade,
  version int not null check (version >= 1),
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'superseded')),
  content jsonb not null default '{}'::jsonb check (jsonb_typeof(content) = 'object'),
  change_summary text,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  submitted_at timestamptz,
  decided_by uuid references public.profiles(id) on delete set null,
  decided_at timestamptz,
  rejection_reason text,
  unique (opportunity_id, version),
  constraint rejected_needs_reason check (status <> 'rejected' or length(coalesce(rejection_reason, '')) > 0)
);
create unique index brd_one_open_draft on public.brd_versions (opportunity_id) where status in ('draft', 'submitted');

create or replace function app.guard_brd() returns trigger
language plpgsql set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'a BRD starts as a draft' using errcode = '22023'; end if;
    return new;
  end if;
  if old.status in ('approved', 'rejected', 'superseded') then
    -- Only approved -> superseded is allowed, done by the approval function.
    if not (old.status = 'approved' and new.status = 'superseded'
            and coalesce(current_setting('nexora.brd_decision', true), '') = new.opportunity_id::text)
       or new.content is distinct from old.content then
      raise exception 'approved or closed BRD versions are immutable; create a new version' using errcode = '22023';
    end if;
  end if;
  if old.status = 'submitted' and new.content is distinct from old.content then
    raise exception 'a submitted BRD cannot be edited; withdraw it first' using errcode = '22023';
  end if;
  if new.status in ('approved', 'rejected') and old.status <> new.status
     and coalesce(current_setting('nexora.brd_decision', true), '') <> new.opportunity_id::text then
    raise exception 'BRD decisions go through decide_brd()' using errcode = '42501';
  end if;
  if new.version <> old.version or new.opportunity_id <> old.opportunity_id then
    raise exception 'BRD identity is immutable' using errcode = '22023';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_brd before insert or update on public.brd_versions
  for each row execute function app.guard_brd();
create trigger audit_brd after insert or update on public.brd_versions
  for each row execute function app.audit_row('version', 'status', 'decided_by', 'rejection_reason');

create or replace function public.new_brd_version(p_opportunity_id uuid, p_change_summary text default null)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_prev public.brd_versions; v_id uuid;
begin
  if not app.can_write_opportunity(p_opportunity_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v_prev from public.brd_versions where opportunity_id = p_opportunity_id order by version desc limit 1;
  insert into public.brd_versions (opportunity_id, version, content, change_summary, created_by)
  values (p_opportunity_id, coalesce(v_prev.version, 0) + 1, coalesce(v_prev.content, '{}'::jsonb), p_change_summary, auth.uid())
  returning id into v_id;
  return v_id;
end $$;

create or replace function public.decide_brd(p_brd_id uuid, p_approve boolean, p_reason text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare v public.brd_versions;
begin
  if not app.has_permission('brd.approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from public.brd_versions where id = p_brd_id for update;
  if not found or not app.can_read_opportunity(v.opportunity_id) then raise exception 'BRD not found' using errcode = 'P0002'; end if;
  if v.status <> 'submitted' then raise exception 'only a submitted BRD can be decided' using errcode = '22023'; end if;
  if not p_approve and length(coalesce(trim(p_reason), '')) = 0 then raise exception 'a rejection needs a reason' using errcode = '22023'; end if;
  perform set_config('nexora.brd_decision', v.opportunity_id::text, true);
  if p_approve then
    update public.brd_versions set status = 'superseded' where opportunity_id = v.opportunity_id and status = 'approved';
  end if;
  update public.brd_versions
     set status = case when p_approve then 'approved' else 'rejected' end,
         decided_by = auth.uid(), decided_at = now(), rejection_reason = case when p_approve then null else p_reason end
   where id = p_brd_id;
  perform set_config('nexora.brd_decision', '', true);
  perform app.log_audit(case when p_approve then 'brd_approved' else 'brd_rejected' end, 'brd_versions', p_brd_id::text,
    jsonb_build_object('version', v.version, 'opportunity_id', v.opportunity_id));
end $$;

-- Service catalogue -------------------------------------------------------
create type public.pricing_model as enum ('one_time', 'monthly', 'annual', 'hourly', 'per_deliverable', 'package', 'custom');

create table public.services (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  name text not null check (length(trim(name)) between 1 and 200),
  category text not null,
  description text,
  pricing_model public.pricing_model not null,
  unit_label text,
  list_price numeric(14, 2) check (list_price is null or list_price >= 0),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  deliverables jsonb not null default '[]'::jsonb check (jsonb_typeof(deliverables) = 'array'),
  task_template jsonb not null default '[]'::jsonb check (jsonb_typeof(task_template) = 'array'), -- [{task, role, hours}]
  skills text[] not null default '{}',
  tools text[] not null default '{}',
  dependencies text[] not null default '{}',
  standard_duration_days int check (standard_duration_days is null or standard_duration_days > 0),
  status text not null default 'active' check (status in ('draft', 'active', 'retired')),
  client_id uuid references public.clients(id) on delete restrict,   -- set only for a client-specific custom service
  based_on_service_id uuid references public.services(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger audit_services after insert or update on public.services
  for each row execute function app.audit_row('code', 'name', 'pricing_model', 'list_price', 'status', 'client_id');

-- Internal costing (pricing.internal only) ---------------------------------
create table public.role_cost_rates (
  role_label text primary key check (length(trim(role_label)) between 1 and 80),
  hourly_cost numeric(10, 2) not null check (hourly_cost >= 0),
  notes text,
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
create table public.service_costing (
  service_id uuid primary key references public.services(id) on delete cascade,
  floor_unit_price numeric(14, 2) check (floor_unit_price is null or floor_unit_price >= 0),
  direct_cost_per_unit numeric(14, 2) not null default 0 check (direct_cost_per_unit >= 0),
  notes text,
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
create trigger audit_role_cost_rates after insert or update or delete on public.role_cost_rates
  for each row execute function app.audit_row('role_label', 'hourly_cost');
create trigger audit_service_costing after insert or update on public.service_costing
  for each row execute function app.audit_row('service_id', 'floor_unit_price', 'direct_cost_per_unit');

-- Quotations --------------------------------------------------------------
create table public.quotations (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities(id) on delete restrict,
  brd_version_id uuid not null references public.brd_versions(id) on delete restrict,
  number text unique,
  version int not null default 1,
  status text not null default 'draft'
    check (status in ('draft', 'submitted', 'approved', 'rejected', 'sent', 'accepted', 'declined', 'superseded')),
  currency text not null default 'INR' check (currency ~ '^[A-Z]{3}$'),
  valid_until date,
  intro text,
  terms text,                       -- entered by a person; never generated
  tax_label text,                   -- e.g. as entered by finance; null = taxes not stated
  tax_percent numeric(5, 2) check (tax_percent is null or (tax_percent >= 0 and tax_percent <= 100)),
  subtotal numeric(14, 2) not null default 0,
  discount_total numeric(14, 2) not null default 0,
  tax_amount numeric(14, 2) not null default 0,
  total numeric(14, 2) not null default 0,
  rejection_reason text,
  override_reason text,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  sent_at timestamptz,
  accepted_at timestamptz,
  acceptance_evidence text,
  snapshot jsonb,                   -- frozen at acceptance: items, prices, terms, totals
  pdf_document_id uuid references public.documents(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (opportunity_id, version),
  constraint accepted_has_snapshot check (status <> 'accepted' or snapshot is not null)
);

create table public.quotation_items (
  id uuid primary key default gen_random_uuid(),
  quotation_id uuid not null references public.quotations(id) on delete cascade,
  position int not null default 0,
  service_id uuid references public.services(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 200),
  description text,
  pricing_model public.pricing_model not null,
  quantity numeric(10, 2) not null default 1 check (quantity > 0),
  unit_label text,
  unit_price numeric(14, 2) not null default 0 check (unit_price >= 0),
  discount numeric(14, 2) not null default 0 check (discount >= 0),
  complimentary boolean not null default false,
  line_total numeric(14, 2) generated always as (
    case when complimentary then 0 else greatest(quantity * unit_price - discount, 0) end) stored,
  created_at timestamptz not null default now()
);

create table public.quotation_item_costs (
  item_id uuid primary key references public.quotation_items(id) on delete cascade,
  est_hours numeric(10, 2) not null default 0 check (est_hours >= 0),
  hourly_cost numeric(10, 2) not null default 0 check (hourly_cost >= 0),
  direct_expenses numeric(14, 2) not null default 0 check (direct_expenses >= 0),
  vendor_costs numeric(14, 2) not null default 0 check (vendor_costs >= 0),
  floor_unit_price numeric(14, 2),
  internal_cost numeric(14, 2) generated always as (est_hours * hourly_cost + direct_expenses + vendor_costs) stored,
  updated_at timestamptz not null default now()
);

create or replace function app.quote_is_draft(p_quote uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.quotations where id = p_quote and status = 'draft')
$$;

-- Items and costs change only while the quote is a draft.
create or replace function app.guard_quote_item() returns trigger
language plpgsql set search_path = '' as $$
declare v_quote uuid;
begin
  if tg_table_name = 'quotation_items' then v_quote := coalesce(new.quotation_id, old.quotation_id);
  else select quotation_id into v_quote from public.quotation_items where id = coalesce(new.item_id, old.item_id);
  end if;
  if v_quote is not null and not app.quote_is_draft(v_quote) then
    raise exception 'quotation is locked; create a new version to change it' using errcode = '22023';
  end if;
  return coalesce(new, old);
end $$;
create trigger guard_quote_items before insert or update or delete on public.quotation_items
  for each row execute function app.guard_quote_item();
create trigger guard_quote_item_costs before insert or update or delete on public.quotation_item_costs
  for each row execute function app.guard_quote_item();

-- Default internal estimate for a line from its service template and role rates.
create or replace function app.estimate_item_cost() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_hours numeric := 0; v_cost numeric := 0; v_floor numeric; v_direct numeric := 0; t jsonb; r numeric;
begin
  if new.service_id is not null then
    for t in select * from jsonb_array_elements((select task_template from public.services where id = new.service_id)) loop
      select hourly_cost into r from public.role_cost_rates where role_label = t->>'role';
      v_hours := v_hours + coalesce((t->>'hours')::numeric, 0);
      v_cost := v_cost + coalesce((t->>'hours')::numeric, 0) * coalesce(r, 0);
    end loop;
    select floor_unit_price, direct_cost_per_unit into v_floor, v_direct from public.service_costing where service_id = new.service_id;
  end if;
  insert into public.quotation_item_costs (item_id, est_hours, hourly_cost, direct_expenses, floor_unit_price)
  values (new.id, v_hours * new.quantity, case when v_hours > 0 then round(v_cost / v_hours, 2) else 0 end,
          coalesce(v_direct, 0) * new.quantity, v_floor)
  on conflict (item_id) do update set
    est_hours = excluded.est_hours, hourly_cost = excluded.hourly_cost,
    direct_expenses = excluded.direct_expenses, floor_unit_price = excluded.floor_unit_price, updated_at = now()
  where tg_op = 'INSERT' or old.quantity is distinct from new.quantity or old.service_id is distinct from new.service_id;
  return null;
end $$;
create trigger estimate_item_cost after insert or update of quantity, service_id on public.quotation_items
  for each row execute function app.estimate_item_cost();

create or replace function app.recalc_quote(p_quote uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_sub numeric; v_disc numeric; v_tax numeric; v_pct numeric;
begin
  select coalesce(sum(case when complimentary then 0 else quantity * unit_price end), 0),
         coalesce(sum(case when complimentary then 0 else least(discount, quantity * unit_price) end), 0)
    into v_sub, v_disc from public.quotation_items where quotation_id = p_quote;
  select tax_percent into v_pct from public.quotations where id = p_quote;
  v_tax := round((v_sub - v_disc) * coalesce(v_pct, 0) / 100, 2);
  update public.quotations set subtotal = v_sub, discount_total = v_disc, tax_amount = v_tax,
         total = v_sub - v_disc + v_tax, updated_at = now()
   where id = p_quote and status = 'draft';
end $$;
create or replace function app.quote_items_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.recalc_quote(coalesce(new.quotation_id, old.quotation_id));
  return null;
end $$;
create trigger quote_items_changed after insert or update or delete on public.quotation_items
  for each row execute function app.quote_items_changed();
create or replace function app.quote_tax_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.recalc_quote(new.id);
  return null;
end $$;
create trigger quote_tax_changed after update of tax_percent on public.quotations
  for each row when (old.tax_percent is distinct from new.tax_percent) execute function app.quote_tax_changed();

create or replace function app.guard_quote() returns trigger
language plpgsql set search_path = '' as $$
declare v_decision boolean := coalesce(current_setting('nexora.quote_decision', true), '') = coalesce(new.id, old.id)::text;
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then raise exception 'a quotation starts as a draft' using errcode = '22023'; end if;
    if not exists (select 1 from public.brd_versions b where b.id = new.brd_version_id
                   and b.opportunity_id = new.opportunity_id and b.status = 'approved') then
      raise exception 'a quotation needs the approved BRD of the same opportunity' using errcode = '22023';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'only a draft quotation can be deleted' using errcode = '22023'; end if;
    return old;
  end if;
  if new.opportunity_id <> old.opportunity_id or new.version <> old.version or new.brd_version_id <> old.brd_version_id then
    raise exception 'quotation identity is immutable' using errcode = '22023';
  end if;
  if old.status <> 'draft' then
    -- After submission only status moves (and the generated PDF link) are allowed.
    if (new.valid_until, new.intro, new.terms, new.tax_label, new.tax_percent, new.currency, new.subtotal,
        new.discount_total, new.tax_amount, new.total, new.override_reason, new.approved_by, new.approved_at, new.snapshot)
       is distinct from
       (old.valid_until, old.intro, old.terms, old.tax_label, old.tax_percent, old.currency, old.subtotal,
        old.discount_total, old.tax_amount, old.total, old.override_reason, old.approved_by, old.approved_at, old.snapshot)
       and not v_decision then
      raise exception 'quotation is locked; create a new version to change it' using errcode = '22023';
    end if;
  end if;
  if new.status is distinct from old.status and not v_decision then
    if not ((old.status = 'submitted' and new.status = 'draft')        -- withdraw
         or (old.status = 'approved' and new.status = 'sent')
         or (old.status in ('approved', 'sent') and new.status = 'declined')) then
      raise exception 'quotation status % -> % is not allowed here', old.status, new.status using errcode = '22023';
    end if;
    if new.status = 'sent' then new.sent_at := now(); end if;
  end if;
  if old.status = 'accepted' and not v_decision then
    raise exception 'an accepted quotation is immutable' using errcode = '22023';
  end if;
  new.updated_at := now();
  return new;
end $$;
create trigger guard_quote before insert or update or delete on public.quotations
  for each row execute function app.guard_quote();
create trigger audit_quotations after insert or update on public.quotations
  for each row execute function app.audit_row('number', 'version', 'status', 'total', 'approved_by', 'override_reason', 'accepted_at');

create or replace function public.submit_quotation(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.quotations;
begin
  select * into v from public.quotations where id = p_id for update;
  if not found or not app.can_write_opportunity(v.opportunity_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status <> 'draft' then raise exception 'only a draft can be submitted' using errcode = '22023'; end if;
  if not exists (select 1 from public.quotation_items where quotation_id = p_id) then
    raise exception 'add at least one line before submitting' using errcode = '22023';
  end if;
  perform app.recalc_quote(p_id);
  perform set_config('nexora.quote_decision', p_id::text, true);
  update public.quotations set status = 'submitted' where id = p_id;
  perform set_config('nexora.quote_decision', '', true);
end $$;

-- Approval checks internal cost and floors. Below break-even or below a
-- service floor needs an admin override with a reason.
create or replace function public.decide_quotation(p_id uuid, p_approve boolean, p_reason text default null)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v public.quotations; v_cost numeric; v_below_floor int; v_contribution numeric; v_net numeric;
begin
  if not app.has_permission('quotes.approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from public.quotations where id = p_id for update;
  if not found or not app.can_read_opportunity(v.opportunity_id) then raise exception 'quotation not found' using errcode = 'P0002'; end if;
  if v.status <> 'submitted' then raise exception 'only a submitted quotation can be decided' using errcode = '22023'; end if;
  select coalesce(sum(c.internal_cost), 0),
         count(*) filter (where c.floor_unit_price is not null and not i.complimentary and i.unit_price < c.floor_unit_price)
    into v_cost, v_below_floor
    from public.quotation_items i left join public.quotation_item_costs c on c.item_id = i.id where i.quotation_id = p_id;
  v_net := v.subtotal - v.discount_total;
  v_contribution := v_net - v_cost;
  perform set_config('nexora.quote_decision', p_id::text, true);
  if not p_approve then
    if length(coalesce(trim(p_reason), '')) = 0 then raise exception 'a rejection needs a reason' using errcode = '22023'; end if;
    update public.quotations set status = 'rejected', rejection_reason = p_reason where id = p_id;
  else
    if (v_contribution < 0 or v_below_floor > 0) then
      if not (app.has_role('admin') or app.has_role('super_admin')) then
        raise exception 'below break-even or floor price: an admin must approve with a reason' using errcode = '22023';
      end if;
      if length(coalesce(trim(p_reason), '')) = 0 then
        raise exception 'below break-even or floor price: give an override reason' using errcode = '22023';
      end if;
    end if;
    update public.quotations
       set status = 'approved', approved_by = auth.uid(), approved_at = now(),
           override_reason = case when v_contribution < 0 or v_below_floor > 0 then p_reason end,
           number = coalesce(number, 'BBM-Q-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' ||
                    lpad(nextval('public.quotation_number_seq')::text, 4, '0'))
     where id = p_id;
  end if;
  perform set_config('nexora.quote_decision', '', true);
  perform app.log_audit(case when p_approve then 'quotation_approved' else 'quotation_rejected' end, 'quotations', p_id::text,
    jsonb_build_object('net', v_net, 'internal_cost', v_cost, 'contribution', v_contribution, 'below_floor_lines', v_below_floor,
                       'override', p_approve and (v_contribution < 0 or v_below_floor > 0)));
  return jsonb_build_object('net', v_net, 'internal_cost', v_cost, 'contribution', v_contribution, 'below_floor_lines', v_below_floor);
end $$;
create sequence public.quotation_number_seq;

-- Acceptance freezes what was agreed. Later invoices and agreements read this snapshot.
create or replace function public.accept_quotation(p_id uuid, p_evidence text) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.quotations; v_items jsonb;
begin
  select * into v from public.quotations where id = p_id for update;
  if not found or not app.can_write_opportunity(v.opportunity_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status not in ('approved', 'sent') then raise exception 'only an approved or sent quotation can be accepted' using errcode = '22023'; end if;
  if length(coalesce(trim(p_evidence), '')) = 0 then raise exception 'record how the client accepted (email, signed copy, call)' using errcode = '22023'; end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', name, 'description', description, 'service_id', service_id,
           'pricing_model', pricing_model, 'quantity', quantity, 'unit_label', unit_label, 'unit_price', unit_price,
           'discount', discount, 'complimentary', complimentary, 'line_total', line_total) order by position, created_at), '[]'::jsonb)
    into v_items from public.quotation_items where quotation_id = p_id;
  perform set_config('nexora.quote_decision', p_id::text, true);
  update public.quotations set status = 'accepted', accepted_at = now(), acceptance_evidence = p_evidence,
    snapshot = jsonb_build_object('number', v.number, 'version', v.version, 'currency', v.currency, 'valid_until', v.valid_until,
      'terms', v.terms, 'tax_label', v.tax_label, 'tax_percent', v.tax_percent, 'subtotal', v.subtotal,
      'discount_total', v.discount_total, 'tax_amount', v.tax_amount, 'total', v.total, 'items', v_items,
      'brd_version_id', v.brd_version_id, 'accepted_at', now())
   where id = p_id;
  update public.quotations set status = 'superseded' where opportunity_id = v.opportunity_id and id <> p_id and status in ('approved', 'sent');
  perform set_config('nexora.quote_decision', '', true);
  perform app.log_audit('quotation_accepted', 'quotations', p_id::text, jsonb_build_object('total', v.total));
end $$;

create or replace function public.new_quotation_version(p_from uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v public.quotations; v_new uuid; v_brd uuid; v_ver int;
begin
  select * into v from public.quotations where id = p_from;
  if not found or not app.can_write_opportunity(v.opportunity_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status = 'accepted' then raise exception 'an accepted quotation changes through a change request' using errcode = '22023'; end if;
  select id into v_brd from public.brd_versions where opportunity_id = v.opportunity_id and status = 'approved';
  if v_brd is null then raise exception 'the opportunity has no approved BRD' using errcode = '22023'; end if;
  select max(version) + 1 into v_ver from public.quotations where opportunity_id = v.opportunity_id;
  insert into public.quotations (opportunity_id, brd_version_id, version, currency, valid_until, intro, terms, tax_label, tax_percent)
  values (v.opportunity_id, v_brd, v_ver, v.currency, v.valid_until, v.intro, v.terms, v.tax_label, v.tax_percent)
  returning id into v_new;
  insert into public.quotation_items (quotation_id, position, service_id, name, description, pricing_model, quantity, unit_label, unit_price, discount, complimentary)
  select v_new, position, service_id, name, description, pricing_model, quantity, unit_label, unit_price, discount, complimentary
    from public.quotation_items where quotation_id = p_from;
  if v.status in ('draft', 'submitted', 'approved', 'sent') then
    perform set_config('nexora.quote_decision', p_from::text, true);
    update public.quotations set status = 'superseded' where id = p_from;
    perform set_config('nexora.quote_decision', '', true);
  end if;
  return v_new;
end $$;

revoke execute on function public.new_brd_version(uuid, text), public.decide_brd(uuid, boolean, text),
  public.submit_quotation(uuid), public.decide_quotation(uuid, boolean, text), public.accept_quotation(uuid, text),
  public.new_quotation_version(uuid) from public, anon;
grant execute on function public.new_brd_version(uuid, text), public.decide_brd(uuid, boolean, text),
  public.submit_quotation(uuid), public.decide_quotation(uuid, boolean, text), public.accept_quotation(uuid, text),
  public.new_quotation_version(uuid) to authenticated;
revoke execute on function app.estimate_item_cost(), app.recalc_quote(uuid), app.quote_items_changed(), app.quote_tax_changed() from public, anon, authenticated;
grant usage on sequence public.quotation_number_seq to authenticated;

-- RLS ---------------------------------------------------------------------
alter table public.org_profile enable row level security;
alter table public.discovery_records enable row level security;
alter table public.research_records enable row level security;
alter table public.research_facts enable row level security;
alter table public.brd_versions enable row level security;
alter table public.services enable row level security;
alter table public.role_cost_rates enable row level security;
alter table public.service_costing enable row level security;
alter table public.quotations enable row level security;
alter table public.quotation_items enable row level security;
alter table public.quotation_item_costs enable row level security;

create policy org_profile_select on public.org_profile for select to authenticated using (app.is_staff());
create policy org_profile_update on public.org_profile for update to authenticated
  using (app.has_permission('settings.manage')) with check (app.has_permission('settings.manage'));

create policy discovery_select on public.discovery_records for select to authenticated using (app.can_read_opportunity(opportunity_id));
create policy discovery_write on public.discovery_records for all to authenticated
  using (app.can_write_opportunity(opportunity_id)) with check (app.can_write_opportunity(opportunity_id));
create policy research_select on public.research_records for select to authenticated using (app.can_read_opportunity(opportunity_id));
create policy research_write on public.research_records for all to authenticated
  using (app.can_write_opportunity(opportunity_id)) with check (app.can_write_opportunity(opportunity_id));
create policy research_facts_select on public.research_facts for select to authenticated
  using (exists (select 1 from public.research_records r where r.id = research_id and app.can_read_opportunity(r.opportunity_id)));
create policy research_facts_write on public.research_facts for all to authenticated
  using (exists (select 1 from public.research_records r where r.id = research_id and app.can_write_opportunity(r.opportunity_id)))
  with check (exists (select 1 from public.research_records r where r.id = research_id and app.can_write_opportunity(r.opportunity_id)));

create policy brd_select on public.brd_versions for select to authenticated using (app.can_read_opportunity(opportunity_id));
create policy brd_insert on public.brd_versions for insert to authenticated with check (app.can_write_opportunity(opportunity_id));
create policy brd_update on public.brd_versions for update to authenticated
  using (app.can_write_opportunity(opportunity_id)) with check (app.can_write_opportunity(opportunity_id));

create policy services_select on public.services for select to authenticated using (app.is_staff() and app.has_permission('services.read'));
create policy services_insert on public.services for insert to authenticated with check (app.has_permission('services.write'));
create policy services_update on public.services for update to authenticated
  using (app.has_permission('services.write')) with check (app.has_permission('services.write'));

create policy role_cost_rates_all on public.role_cost_rates for all to authenticated
  using (app.has_permission('pricing.internal')) with check (app.has_permission('pricing.internal') and app.has_permission('services.write'));
create policy service_costing_all on public.service_costing for all to authenticated
  using (app.has_permission('pricing.internal')) with check (app.has_permission('pricing.internal') and app.has_permission('services.write'));

create policy quotations_select on public.quotations for select to authenticated using (app.can_read_opportunity(opportunity_id));
create policy quotations_insert on public.quotations for insert to authenticated with check (app.can_write_opportunity(opportunity_id));
create policy quotations_update on public.quotations for update to authenticated
  using (app.can_write_opportunity(opportunity_id)) with check (app.can_write_opportunity(opportunity_id));
create policy quotations_delete on public.quotations for delete to authenticated using (app.can_write_opportunity(opportunity_id));
create policy quotation_items_select on public.quotation_items for select to authenticated
  using (exists (select 1 from public.quotations q where q.id = quotation_id and app.can_read_opportunity(q.opportunity_id)));
create policy quotation_items_write on public.quotation_items for all to authenticated
  using (exists (select 1 from public.quotations q where q.id = quotation_id and app.can_write_opportunity(q.opportunity_id)))
  with check (exists (select 1 from public.quotations q where q.id = quotation_id and app.can_write_opportunity(q.opportunity_id)));
create policy quotation_item_costs_select on public.quotation_item_costs for select to authenticated
  using (app.has_permission('pricing.internal'));
create policy quotation_item_costs_update on public.quotation_item_costs for update to authenticated
  using (app.has_permission('pricing.internal')) with check (app.has_permission('pricing.internal'));

grant select, update on public.org_profile to authenticated;
grant select, insert, update, delete on public.discovery_records, public.research_records, public.research_facts,
  public.quotation_items to authenticated;
grant select, insert, update on public.brd_versions, public.services, public.quotations to authenticated;
grant delete on public.quotations to authenticated;
grant select, insert, update, delete on public.role_cost_rates, public.service_costing to authenticated;
grant select, update on public.quotation_item_costs to authenticated;
grant all on public.org_profile, public.discovery_records, public.research_records, public.research_facts, public.brd_versions,
  public.services, public.role_cost_rates, public.service_costing, public.quotations, public.quotation_items,
  public.quotation_item_costs to service_role;
