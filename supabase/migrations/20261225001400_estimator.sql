-- Service estimator: a configurable rate card (services, sizing questions, add-ons) and
-- estimates built from it in front of a client. An estimate is not a quotation: it carries no
-- terms and is copied into a draft quotation for the normal approval flow.
-- Starting rates are a DRAFT rate card (25 Dec 2026) anchored on BBM's own MOU prices where they
-- exist; BBM confirms or edits them in Settings, Estimator. Until then the UI shows a draft notice.

-- ---------------------------------------------------------------- settings
create table public.estimator_settings (
  id boolean primary key default true check (id),
  hourly_rate numeric(10, 2) not null default 750 check (hourly_rate >= 0),   -- charge per hour used for custom add-ons
  tax_rule_id uuid references public.tax_rules(id) on delete set null,
  validity_days int not null default 15 check (validity_days between 1 and 365),
  rates_confirmed boolean not null default false,
  confirmed_by uuid references public.profiles(id) on delete set null,
  confirmed_at timestamptz,
  updated_by uuid references public.profiles(id) on delete set null default auth.uid(),
  updated_at timestamptz not null default now()
);
create trigger audit_estimator_settings after insert or update on public.estimator_settings
  for each row execute function app.audit_row('hourly_rate', 'tax_rule_id', 'validity_days', 'rates_confirmed');

-- GST as stated by BBM (Jirle, 25 Dec 2026): 18% on the calculated price.
insert into public.tax_rules (name, rate, notes)
values ('GST 18%', 18, 'Rate stated by BBM on 25 Dec 2026: tax is 18% of the calculated price.')
on conflict (name) do nothing;
insert into public.estimator_settings (id, tax_rule_id)
select true, id from public.tax_rules where name = 'GST 18%'
on conflict (id) do nothing;

-- ---------------------------------------------------------------- rate card
create table public.estimator_services (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9][a-z0-9_-]{1,59}$'),
  name text not null check (length(trim(name)) between 1 and 120),
  category text not null check (length(trim(category)) between 1 and 60),
  description text check (description is null or length(description) <= 1000),
  base_label text check (base_label is null or length(base_label) <= 160),     -- null = no base fee
  base_hours numeric(10, 2) not null default 0 check (base_hours >= 0),
  base_price numeric(14, 2) not null default 0 check (base_price >= 0),
  base_billing text not null default 'one_time' check (base_billing in ('one_time', 'monthly')),
  service_id uuid references public.services(id) on delete set null,          -- optional link to the catalogue
  position int not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.estimator_drivers (                -- sizing questions: pages, posts, days...
  id uuid primary key default gen_random_uuid(),
  estimator_service_id uuid not null references public.estimator_services(id) on delete cascade,
  label text not null check (length(trim(label)) between 1 and 160),
  unit text not null check (length(trim(unit)) between 1 and 30),
  hours_per_unit numeric(10, 2) not null default 0 check (hours_per_unit >= 0),
  price_per_unit numeric(14, 2) not null default 0 check (price_per_unit >= 0),
  billing text not null default 'one_time' check (billing in ('one_time', 'monthly')),
  default_qty numeric(10, 2) not null default 0 check (default_qty >= 0),
  max_qty numeric(10, 2) check (max_qty is null or max_qty > 0),
  help text check (help is null or length(help) <= 300),
  position int not null default 0,
  active boolean not null default true
);
create table public.estimator_addons (                 -- the "add-on" button; service null = offered for every service
  id uuid primary key default gen_random_uuid(),
  estimator_service_id uuid references public.estimator_services(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 160),
  unit text not null default 'item' check (length(trim(unit)) between 1 and 30),
  hours_per_unit numeric(10, 2) not null default 0 check (hours_per_unit >= 0),
  price_per_unit numeric(14, 2) not null default 0 check (price_per_unit >= 0),
  billing text not null default 'one_time' check (billing in ('one_time', 'monthly')),
  description text check (description is null or length(description) <= 300),
  position int not null default 0,
  active boolean not null default true
);
create trigger audit_estimator_services after insert or update or delete on public.estimator_services
  for each row execute function app.audit_row('code', 'name', 'base_hours', 'base_price', 'base_billing', 'active');
create trigger audit_estimator_drivers after insert or update or delete on public.estimator_drivers
  for each row execute function app.audit_row('estimator_service_id', 'label', 'hours_per_unit', 'price_per_unit', 'billing', 'active');
create trigger audit_estimator_addons after insert or update or delete on public.estimator_addons
  for each row execute function app.audit_row('estimator_service_id', 'name', 'hours_per_unit', 'price_per_unit', 'billing', 'active');

-- ---------------------------------------------------------------- estimates
create table public.estimate_counters (yr int primary key, last_no int not null default 0);

create table public.estimates (
  id uuid primary key default gen_random_uuid(),
  number text unique,
  title text not null check (length(trim(title)) between 1 and 200),
  prepared_for text not null check (length(trim(prepared_for)) between 1 and 200),
  lead_id uuid references public.leads(id) on delete restrict,
  client_id uuid references public.clients(id) on delete restrict,
  status text not null default 'draft' check (status in ('draft', 'shared', 'converted', 'archived')),
  notes text check (notes is null or length(notes) <= 4000),
  valid_until date,
  tax_label text,
  tax_percent numeric(5, 2) check (tax_percent is null or (tax_percent >= 0 and tax_percent <= 100)),
  adjustment numeric(14, 2) not null default 0 check (adjustment >= 0),   -- negotiated reduction on one-time fees
  one_time_hours numeric(12, 2) not null default 0,
  one_time_subtotal numeric(14, 2) not null default 0,
  one_time_tax numeric(14, 2) not null default 0,
  one_time_total numeric(14, 2) not null default 0,
  monthly_hours numeric(12, 2) not null default 0,
  monthly_subtotal numeric(14, 2) not null default 0,
  monthly_tax numeric(14, 2) not null default 0,
  monthly_total numeric(14, 2) not null default 0,
  quotation_id uuid references public.quotations(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index estimates_lead_idx on public.estimates (lead_id);
create table public.estimate_lines (
  id uuid primary key default gen_random_uuid(),
  estimate_id uuid not null references public.estimates(id) on delete cascade,
  block_id uuid not null,                          -- groups the lines of one service block
  block_title text not null check (length(trim(block_title)) between 1 and 160),
  position int not null default 0,
  kind text not null check (kind in ('base', 'driver', 'addon', 'custom')),
  estimator_service_id uuid references public.estimator_services(id) on delete set null,
  source_id uuid,                                  -- driver or add-on id it came from (informational)
  label text not null check (length(trim(label)) between 1 and 200),
  unit text,
  quantity numeric(10, 2) not null default 1 check (quantity >= 0),
  hours_per_unit numeric(10, 2) not null default 0 check (hours_per_unit >= 0),
  price_per_unit numeric(14, 2) not null default 0 check (price_per_unit >= 0),
  billing text not null default 'one_time' check (billing in ('one_time', 'monthly')),
  complimentary boolean not null default false,
  line_hours numeric(12, 2) generated always as (quantity * hours_per_unit) stored,
  line_amount numeric(14, 2) generated always as (case when complimentary then 0 else quantity * price_per_unit end) stored
);
create index estimate_lines_estimate_idx on public.estimate_lines (estimate_id, position);
create trigger audit_estimates after insert or update on public.estimates
  for each row execute function app.audit_row('number', 'status', 'prepared_for', 'lead_id', 'one_time_total', 'monthly_total', 'quotation_id');

create or replace function app.estimate_defaults() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_no int; v_yr int := extract(year from (now() at time zone 'Asia/Kolkata'))::int; s public.estimator_settings; t public.tax_rules;
begin
  insert into public.estimate_counters (yr, last_no) values (v_yr, 1)
    on conflict (yr) do update set last_no = public.estimate_counters.last_no + 1 returning last_no into v_no;
  new.number := 'EST-' || v_yr || '-' || lpad(v_no::text, 4, '0');
  select * into s from public.estimator_settings where id;
  if new.tax_percent is null and s.tax_rule_id is not null then
    select * into t from public.tax_rules where id = s.tax_rule_id and active;
    if found then new.tax_percent := t.rate; new.tax_label := t.name; end if;
  end if;
  if new.valid_until is null then
    new.valid_until := (now() at time zone 'Asia/Kolkata')::date + coalesce(s.validity_days, 15);
  end if;
  new.created_by := auth.uid();
  new.status := 'draft';
  new.quotation_id := null;
  return new;
end $$;
create trigger estimate_defaults before insert on public.estimates
  for each row execute function app.estimate_defaults();

-- Totals are always computed here; nothing a browser sends is trusted for them.
create or replace function app.recalc_estimate(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.estimates; oh numeric; os numeric; mh numeric; ms numeric; ot numeric; mt numeric; net numeric;
begin
  select * into e from public.estimates where id = p_id;
  if not found then return; end if;
  select coalesce(sum(line_hours) filter (where billing = 'one_time'), 0), coalesce(sum(line_amount) filter (where billing = 'one_time'), 0),
         coalesce(sum(line_hours) filter (where billing = 'monthly'), 0), coalesce(sum(line_amount) filter (where billing = 'monthly'), 0)
    into oh, os, mh, ms from public.estimate_lines where estimate_id = p_id;
  net := greatest(os - e.adjustment, 0);
  ot := round(net * coalesce(e.tax_percent, 0) / 100, 2);
  mt := round(ms * coalesce(e.tax_percent, 0) / 100, 2);
  update public.estimates set one_time_hours = oh, one_time_subtotal = os, one_time_tax = ot, one_time_total = net + ot,
         monthly_hours = mh, monthly_subtotal = ms, monthly_tax = mt, monthly_total = ms + mt, updated_at = now()
   where id = p_id;
end $$;
create or replace function app.estimate_lines_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.recalc_estimate(coalesce(new.estimate_id, old.estimate_id));
  return null;
end $$;
create trigger estimate_lines_changed after insert or update or delete on public.estimate_lines
  for each row execute function app.estimate_lines_changed();
create or replace function app.estimate_inputs_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.recalc_estimate(new.id);
  return null;
end $$;
create trigger estimate_inputs_changed after update of adjustment, tax_percent on public.estimates
  for each row execute function app.estimate_inputs_changed();

-- Converted or archived estimates are frozen; number, creator and totals never change by hand.
create or replace function app.guard_estimate() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if current_setting('nexora.estimate_rpc', true) = new.id::text then return new; end if;
  if old.status in ('converted', 'archived') then
    raise exception 'this estimate is closed; duplicate it to make changes' using errcode = '22023';
  end if;
  if new.number is distinct from old.number or new.created_by is distinct from old.created_by
     or new.quotation_id is distinct from old.quotation_id or new.status = 'converted' then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if pg_trigger_depth() <= 1 and (new.one_time_total is distinct from old.one_time_total or new.monthly_total is distinct from old.monthly_total
     or new.one_time_subtotal is distinct from old.one_time_subtotal or new.monthly_subtotal is distinct from old.monthly_subtotal
     or new.one_time_hours is distinct from old.one_time_hours or new.monthly_hours is distinct from old.monthly_hours
     or new.one_time_tax is distinct from old.one_time_tax or new.monthly_tax is distinct from old.monthly_tax) then
    raise exception 'totals are calculated' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger guard_estimate before update on public.estimates
  for each row execute function app.guard_estimate();
create or replace function app.guard_estimate_line() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_status text;
begin
  select status into v_status from public.estimates where id = coalesce(new.estimate_id, old.estimate_id);
  if v_status in ('converted', 'archived') then
    raise exception 'this estimate is closed; duplicate it to make changes' using errcode = '22023';
  end if;
  return coalesce(new, old);
end $$;
create trigger guard_estimate_line before insert or update or delete on public.estimate_lines
  for each row execute function app.guard_estimate_line();

-- Replace all lines in one transaction (the builder saves the whole estimate at once). Runs as the
-- caller, so RLS decides who may do it.
create or replace function public.save_estimate_lines(p_estimate uuid, p_lines jsonb, p_adjustment numeric)
returns void language plpgsql security invoker set search_path = '' as $$
declare l jsonb; i int := 0;
begin
  if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) > 300 then
    raise exception 'invalid lines' using errcode = '22023';
  end if;
  if not exists (select 1 from public.estimates where id = p_estimate) then
    raise exception 'Record not found' using errcode = 'P0002';
  end if;
  update public.estimates set adjustment = coalesce(p_adjustment, 0) where id = p_estimate;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  delete from public.estimate_lines where estimate_id = p_estimate;
  for l in select * from jsonb_array_elements(p_lines) loop
    insert into public.estimate_lines (estimate_id, block_id, block_title, position, kind, estimator_service_id, source_id,
      label, unit, quantity, hours_per_unit, price_per_unit, billing, complimentary)
    values (p_estimate, (l->>'block_id')::uuid, l->>'block_title', i, l->>'kind', nullif(l->>'estimator_service_id', '')::uuid,
      nullif(l->>'source_id', '')::uuid, l->>'label', nullif(l->>'unit', ''), (l->>'quantity')::numeric,
      (l->>'hours_per_unit')::numeric, (l->>'price_per_unit')::numeric, l->>'billing', coalesce((l->>'complimentary')::boolean, false));
    i := i + 1;
  end loop;
end $$;

-- Copy an estimate into a draft quotation (one quotation line per estimate line, hours kept as
-- the internal estimate). The quotation then goes through the usual approval.
create or replace function public.copy_estimate_to_quotation(p_estimate uuid, p_quote uuid)
returns int language plpgsql security definer set search_path = '' as $$
declare e public.estimates; q public.quotations; l record; v_item uuid; n int := 0;
begin
  select * into e from public.estimates where id = p_estimate;
  if not found or not (app.is_staff() and app.has_permission('sales.write')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into q from public.quotations where id = p_quote;
  if not found or not app.can_write_opportunity(q.opportunity_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if q.status <> 'draft' then raise exception 'the quotation is not a draft' using errcode = '22023'; end if;
  if e.status in ('converted', 'archived') then raise exception 'this estimate is already closed' using errcode = '22023'; end if;
  if not exists (select 1 from public.estimate_lines where estimate_id = p_estimate) then
    raise exception 'the estimate has no lines' using errcode = '22023';
  end if;
  for l in select * from public.estimate_lines where estimate_id = p_estimate and quantity > 0 order by position loop
    insert into public.quotation_items (quotation_id, position, name, description, pricing_model, quantity, unit_label, unit_price, complimentary)
    values (p_quote, 1000 + n, left(l.block_title || ': ' || l.label, 200), null,
            l.billing::public.pricing_model, l.quantity, l.unit, l.price_per_unit, l.complimentary)
    returning id into v_item;
    update public.quotation_item_costs set est_hours = l.line_hours where item_id = v_item;
    n := n + 1;
  end loop;
  if q.tax_percent is null and e.tax_percent is not null then
    update public.quotations set tax_percent = e.tax_percent, tax_label = e.tax_label where id = p_quote;
  end if;
  perform set_config('nexora.estimate_rpc', p_estimate::text, true);
  update public.estimates set status = 'converted', quotation_id = p_quote where id = p_estimate;
  perform set_config('nexora.estimate_rpc', '', true);
  perform app.log_audit('estimate.copied_to_quotation', 'estimate', p_estimate::text, jsonb_build_object('quotation_id', p_quote, 'lines', n));
  return n;
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.estimator_settings enable row level security;
alter table public.estimator_services enable row level security;
alter table public.estimator_drivers enable row level security;
alter table public.estimator_addons enable row level security;
alter table public.estimate_counters enable row level security;
alter table public.estimates enable row level security;
alter table public.estimate_lines enable row level security;

create or replace function app.can_use_estimator() returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and (app.has_permission('sales.read') or app.has_permission('services.read'))
$$;
create or replace function app.can_read_estimate(p_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select app.is_staff() and app.has_permission('sales.read') and exists (
    select 1 from public.estimates e where e.id = p_id and (
      e.created_by = auth.uid() or app.has_permission('leads.read_all') or (e.lead_id is not null and app.can_read_lead(e.lead_id))))
$$;

create policy estimator_settings_select on public.estimator_settings for select to authenticated using (app.can_use_estimator());
create policy estimator_settings_update on public.estimator_settings for update to authenticated
  using (app.has_permission('services.write')) with check (app.has_permission('services.write'));
create policy estimator_services_select on public.estimator_services for select to authenticated using (app.can_use_estimator());
create policy estimator_services_write on public.estimator_services for all to authenticated
  using (app.has_permission('services.write')) with check (app.has_permission('services.write'));
create policy estimator_drivers_select on public.estimator_drivers for select to authenticated using (app.can_use_estimator());
create policy estimator_drivers_write on public.estimator_drivers for all to authenticated
  using (app.has_permission('services.write')) with check (app.has_permission('services.write'));
create policy estimator_addons_select on public.estimator_addons for select to authenticated using (app.can_use_estimator());
create policy estimator_addons_write on public.estimator_addons for all to authenticated
  using (app.has_permission('services.write')) with check (app.has_permission('services.write'));

-- Inline checks on insert/select (INSERT ... RETURNING sees the select policy before helpers can).
create policy estimates_select on public.estimates for select to authenticated using (
  app.is_staff() and app.has_permission('sales.read') and (
    created_by = auth.uid() or app.has_permission('leads.read_all') or (lead_id is not null and app.can_read_lead(lead_id))));
create policy estimates_insert on public.estimates for insert to authenticated with check (
  app.is_staff() and app.has_permission('sales.write') and (lead_id is null or app.can_read_lead(lead_id)));
create policy estimates_update on public.estimates for update to authenticated
  using (app.has_permission('sales.write') and app.can_read_estimate(id))
  with check (app.has_permission('sales.write') and (lead_id is null or app.can_read_lead(lead_id)));
create policy estimate_lines_select on public.estimate_lines for select to authenticated using (app.can_read_estimate(estimate_id));
create policy estimate_lines_insert on public.estimate_lines for insert to authenticated
  with check (app.has_permission('sales.write') and app.can_read_estimate(estimate_id));
create policy estimate_lines_delete on public.estimate_lines for delete to authenticated
  using (app.has_permission('sales.write') and app.can_read_estimate(estimate_id));

grant select, update on public.estimator_settings to authenticated;
grant select, insert, update, delete on public.estimator_services, public.estimator_drivers, public.estimator_addons to authenticated;
grant select, insert, update on public.estimates to authenticated;
grant select, insert, delete on public.estimate_lines to authenticated;
grant all on public.estimator_settings, public.estimator_services, public.estimator_drivers, public.estimator_addons,
  public.estimate_counters, public.estimates, public.estimate_lines to service_role;

revoke execute on function app.estimate_defaults(), app.recalc_estimate(uuid), app.estimate_lines_changed(), app.estimate_inputs_changed(),
  app.guard_estimate(), app.guard_estimate_line() from public, anon, authenticated;
revoke execute on function app.can_use_estimator(), app.can_read_estimate(uuid) from public, anon;
grant execute on function app.can_use_estimator(), app.can_read_estimate(uuid) to authenticated, service_role;
revoke execute on function public.save_estimate_lines(uuid, jsonb, numeric), public.copy_estimate_to_quotation(uuid, uuid) from public, anon;
grant execute on function public.save_estimate_lines(uuid, jsonb, numeric), public.copy_estimate_to_quotation(uuid, uuid) to authenticated, service_role;

-- ---------------------------------------------------------------- draft rate card (BBM to confirm)
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('logo-branding', 'Logo and brand identity', 'Branding', 'Logo and brand assets.', 'Logo design', 3, 2000, 'one_time', 0) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Extra logo concepts', 'concept', 1.5, 1000, 'one_time', 0, null, 0 from public.estimator_services where code = 'logo-branding';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Brand guideline pages', 'page', 2, 1500, 'one_time', 0, 'Colours, typography and usage rules', 1 from public.estimator_services where code = 'logo-branding';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Logo variations (horizontal, stacked, icon)', 'set', 2, 1500, 'one_time', null, 0 from public.estimator_services where code = 'logo-branding';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Stationery set (visiting card, letterhead, envelope)', 'set', 4, 3000, 'one_time', null, 1 from public.estimator_services where code = 'logo-branding';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Logo animation', 'animation', 4, 3500, 'one_time', null, 2 from public.estimator_services where code = 'logo-branding';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('website', 'Website design and development', 'Website', 'Multi-page business website.', 'Website setup (design system, hosting setup, launch)', 16, 12000, 'one_time', 1) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Pages', 'page', 5, 3500, 'one_time', 5, 'Home, About, Services, Contact... each counts as one page', 0 from public.estimator_services where code = 'website';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Content writing', 'page', 1.5, 1000, 'one_time', 0, 'Copy written by BBM instead of supplied by the client', 1 from public.estimator_services where code = 'website';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Contact or enquiry forms', 'form', 1.5, 1000, 'one_time', 1, null, 2 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Blog setup', 'setup', 6, 4500, 'one_time', null, 0 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'E-commerce setup (cart, payments, shipping rules)', 'setup', 24, 18000, 'one_time', null, 1 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Product listing', 'product', 0.5, 300, 'one_time', null, 2 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'WhatsApp chat button', 'item', 1, 750, 'one_time', null, 3 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Additional language', 'language', 8, 6000, 'one_time', null, 4 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'On-page SEO', 'page', 1, 750, 'one_time', null, 5 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Speed optimisation', 'item', 4, 3000, 'one_time', null, 6 from public.estimator_services where code = 'website';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Website maintenance', 'month', 4, 3000, 'monthly', 'Updates, backups and small changes', 7 from public.estimator_services where code = 'website';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('landing-page', 'Landing page', 'Website', 'Single page for a campaign or lead capture.', 'Landing page design and build', 10, 8000, 'one_time', 2) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'A/B test variants', 'variant', 3, 2500, 'one_time', 0, null, 0 from public.estimator_services where code = 'landing-page';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Lead form connected to CRM or WhatsApp', 'item', 2, 1500, 'one_time', null, 0 from public.estimator_services where code = 'landing-page';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Thank-you page', 'page', 1.5, 1000, 'one_time', null, 1 from public.estimator_services where code = 'landing-page';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Tracking pixel and analytics setup', 'item', 1.5, 1200, 'one_time', null, 2 from public.estimator_services where code = 'landing-page';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('graphic-design', 'Website and graphic creatives', 'Design', 'Creatives for the website, social media or ads.', null, 0, 0, 'one_time', 3) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Static creatives', 'creative', 1.5, 1000, 'one_time', 10, null, 0 from public.estimator_services where code = 'graphic-design';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Banners or hero images', 'banner', 2, 1500, 'one_time', 0, null, 1 from public.estimator_services where code = 'graphic-design';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Infographics', 'infographic', 3, 2500, 'one_time', 0, null, 2 from public.estimator_services where code = 'graphic-design';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Source files (editable)', 'set', 0.5, 500, 'one_time', null, 0 from public.estimator_services where code = 'graphic-design';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('print-design', 'Print design', 'Design', 'Pamphlets, brochures, standees and cards.', null, 0, 0, 'one_time', 4) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Pamphlet or flyer sides', 'side', 1.5, 1000, 'one_time', 2, 'A double-sided pamphlet is 2 sides', 0 from public.estimator_services where code = 'print-design';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Brochure pages', 'page', 2, 1500, 'one_time', 0, null, 1 from public.estimator_services where code = 'print-design';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Standee or banner', 'design', 2, 1500, 'one_time', 0, null, 2 from public.estimator_services where code = 'print-design';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Visiting card', 'design', 1, 750, 'one_time', 0, null, 3 from public.estimator_services where code = 'print-design';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Print-ready file preparation for vendor', 'item', 1, 500, 'one_time', null, 0 from public.estimator_services where code = 'print-design';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('seo', 'Search engine optimisation (SEO)', 'Marketing', 'Search visibility for the website.', 'SEO audit and setup', 8, 6000, 'one_time', 5) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'SEO maintenance days', 'day/month', 8, 5000, 'monthly', 2, 'One day = 8 working hours per month', 0 from public.estimator_services where code = 'seo';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Keywords tracked', 'keyword', 0.25, 150, 'monthly', 10, null, 1 from public.estimator_services where code = 'seo';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Blog articles', 'article/month', 3, 2000, 'monthly', 2, null, 2 from public.estimator_services where code = 'seo';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Google Search Console and Analytics setup', 'item', 2, 1500, 'one_time', null, 0 from public.estimator_services where code = 'seo';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Local SEO (map listings)', 'month', 3, 2000, 'monthly', null, 1 from public.estimator_services where code = 'seo';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('social-media', 'Social media marketing', 'Marketing', 'Monthly content and page management.', 'Content calendar and monthly report', 4, 3000, 'monthly', 6) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Posts', 'post/month', 1.5, 800, 'monthly', 12, null, 0 from public.estimator_services where code = 'social-media';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Stories', 'story/month', 0.5, 300, 'monthly', 12, null, 1 from public.estimator_services where code = 'social-media';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Reels (edited from client footage)', 'reel/month', 4, 3000, 'monthly', 4, null, 2 from public.estimator_services where code = 'social-media';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Carousel posts', 'carousel/month', 2.5, 1500, 'monthly', 0, null, 3 from public.estimator_services where code = 'social-media';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Platforms managed', 'platform', 3, 2000, 'monthly', 1, 'Instagram, Facebook, LinkedIn... scheduling and upkeep', 4 from public.estimator_services where code = 'social-media';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Photo or video shoot', 'day', 8, 8000, 'one_time', null, 0 from public.estimator_services where code = 'social-media';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Community management (replies and comments)', 'month', 10, 6000, 'monthly', null, 1 from public.estimator_services where code = 'social-media';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Influencer coordination', 'month', 6, 4500, 'monthly', null, 2 from public.estimator_services where code = 'social-media';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Festival creative pack', 'pack', 4, 2500, 'one_time', null, 3 from public.estimator_services where code = 'social-media';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('paid-ads', 'Performance marketing (paid ads)', 'Marketing', 'Campaign management. Ad spend is paid to the platform and is not included.', 'Ad account setup and tracking', 6, 5000, 'one_time', 7) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Ad platforms managed', 'platform/month', 10, 7500, 'monthly', 1, 'Meta, Google...', 0 from public.estimator_services where code = 'paid-ads';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Ad creatives', 'creative/month', 1.5, 1000, 'monthly', 6, null, 1 from public.estimator_services where code = 'paid-ads';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Conversion tracking (pixel and server events)', 'item', 4, 3000, 'one_time', null, 0 from public.estimator_services where code = 'paid-ads';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Monthly performance review call', 'month', 1, 1000, 'monthly', null, 1 from public.estimator_services where code = 'paid-ads';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('ai-video', 'AI reels and video production', 'Content', 'AI-generated and edited video.', null, 0, 0, 'one_time', 8) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'AI reels', 'reel', 6, 5000, 'one_time', 5, null, 0 from public.estimator_services where code = 'ai-video';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Edited reels from client footage', 'reel', 4, 3000, 'one_time', 0, null, 1 from public.estimator_services where code = 'ai-video';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Explainer video', '30 seconds', 8, 7000, 'one_time', 0, null, 2 from public.estimator_services where code = 'ai-video';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Script writing', 'script', 1, 750, 'one_time', null, 0 from public.estimator_services where code = 'ai-video';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Voiceover', 'video', 1, 1000, 'one_time', null, 1 from public.estimator_services where code = 'ai-video';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Subtitles', 'video', 0.5, 300, 'one_time', null, 2 from public.estimator_services where code = 'ai-video';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('whatsapp-automation', 'WhatsApp automation', 'Automation', 'Automated WhatsApp replies and flows. WhatsApp/Meta messaging charges are not included.', 'Automation setup', 10, 7000, 'one_time', 9) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Additional automated flows', 'flow', 3, 2000, 'one_time', 0, null, 0 from public.estimator_services where code = 'whatsapp-automation';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Recurring maintenance', 'month', 4, 3000, 'monthly', 1, 'Monitoring and changes after setup', 1 from public.estimator_services where code = 'whatsapp-automation';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'CRM integration', 'integration', 6, 4500, 'one_time', null, 0 from public.estimator_services where code = 'whatsapp-automation';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Message template approval support', 'template', 1, 750, 'one_time', null, 1 from public.estimator_services where code = 'whatsapp-automation';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('google-business', 'Google Business Profile', 'Marketing', 'Google Maps and Search listing.', 'Profile setup and optimisation', 3, 2000, 'one_time', 10) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Profile posts', 'post/month', 0.75, 400, 'monthly', 0, null, 0 from public.estimator_services where code = 'google-business';
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Review response management', 'month', 2, 1500, 'monthly', 0, null, 1 from public.estimator_services where code = 'google-business';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Photo upload and optimisation', 'set', 1, 500, 'one_time', null, 0 from public.estimator_services where code = 'google-business';
insert into public.estimator_services (code, name, category, description, base_label, base_hours, base_price, base_billing, position) values ('email-marketing', 'Email marketing', 'Marketing', 'Newsletters and campaigns.', 'List setup and email template', 6, 4500, 'one_time', 11) on conflict (code) do nothing;
insert into public.estimator_drivers (estimator_service_id, label, unit, hours_per_unit, price_per_unit, billing, default_qty, help, position) select id, 'Email campaigns', 'campaign/month', 3, 2000, 'monthly', 2, null, 0 from public.estimator_services where code = 'email-marketing';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) select id, 'Automated email sequence', 'sequence', 6, 4500, 'one_time', null, 0 from public.estimator_services where code = 'email-marketing';
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) values (null, 'Extra revision round', 'round', 2, 1500, 'one_time', 'Beyond the revisions agreed for the service', 100);
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) values (null, 'Additional meeting or workshop', 'meeting', 2, 1500, 'one_time', null, 101);
insert into public.estimator_addons (estimator_service_id, name, unit, hours_per_unit, price_per_unit, billing, description, position) values (null, 'Priority delivery', 'item', 4, 3000, 'one_time', 'Work scheduled ahead of the normal queue', 102);
