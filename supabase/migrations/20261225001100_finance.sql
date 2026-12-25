-- Phase 8a: finance. Tax rules configured by BBM (nothing assumed), invoice drafts from the
-- accepted quotation / retainer period, human issue with immutable numbered invoices, payments
-- recorded from evidence and allocated to invoices (partial payments), credit notes, expenses,
-- tool subscriptions, contractor payouts against payable hours, and an engagement profitability
-- view restricted to finance / pricing roles. Billing never changes delivery state.

alter table public.org_profile
  add column invoice_prefix text not null default 'BBM' check (invoice_prefix ~ '^[A-Z0-9-]{1,8}$'),
  add column payment_instructions text,     -- bank / UPI details exactly as BBM provides them
  add column default_payment_terms text;

-- ---------------------------------------------------------------- tax rules (configured, never assumed)
create table public.tax_rules (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (length(trim(name)) between 1 and 60),   -- e.g. as advised by BBM's accountant
  rate numeric(5, 2) not null check (rate >= 0 and rate <= 100),
  active boolean not null default true,
  notes text,
  created_at timestamptz not null default now()
);
create trigger tax_rules_audit after insert or update on public.tax_rules
  for each row execute function app.audit_row('name', 'rate', 'active');

-- ---------------------------------------------------------------- invoices
create table public.invoice_counters (
  fy text primary key,              -- Indian financial year, e.g. 26-27 (April to March)
  last_no int not null default 0
);

create table public.invoices (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  engagement_id uuid references public.engagements(id) on delete restrict,
  period_id uuid references public.retainer_periods(id) on delete restrict,
  number text unique,
  status text not null default 'draft' check (status in ('draft', 'issued', 'partially_paid', 'paid', 'void')),
  issue_date date,
  due_date date,
  po_number text,
  place_of_supply text,
  payment_terms text,
  notes text,
  currency text not null default 'INR',
  subtotal numeric(14, 2) not null default 0,
  tax_total numeric(14, 2) not null default 0,
  total numeric(14, 2) not null default 0,
  amount_paid numeric(14, 2) not null default 0,
  credited numeric(14, 2) not null default 0,
  balance numeric(14, 2) generated always as (total - amount_paid - credited) stored,
  billing_snapshot jsonb,           -- frozen at issue: seller and buyer details as stored then
  issued_by uuid references public.profiles(id) on delete set null,
  issued_at timestamptz,
  void_reason text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint due_after_issue check (due_date is null or issue_date is null or due_date >= issue_date)
);
create index invoices_client on public.invoices (client_id, status);
create unique index invoices_one_per_period on public.invoices (period_id) where period_id is not null and status <> 'void';
create trigger invoices_updated_at before update on public.invoices for each row execute function app.set_updated_at();
create trigger invoices_audit after insert or update on public.invoices
  for each row execute function app.audit_row('status', 'number', 'total', 'amount_paid', 'credited', 'due_date');

create table public.invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  position int not null default 0,
  description text not null check (length(trim(description)) between 1 and 500),
  sac_code text,                    -- entered by a person when BBM uses one
  quantity numeric(12, 2) not null default 1 check (quantity > 0),
  unit_price numeric(14, 2) not null check (unit_price >= 0),
  amount numeric(14, 2) generated always as (round(quantity * unit_price, 2)) stored
);
create table public.invoice_taxes (
  invoice_id uuid not null references public.invoices(id) on delete cascade,
  tax_rule_id uuid not null references public.tax_rules(id) on delete restrict,
  name text not null,
  rate numeric(5, 2) not null,
  amount numeric(14, 2) not null default 0,
  primary key (invoice_id, tax_rule_id)
);

create or replace function app.recalc_invoice(p_invoice uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare v_sub numeric;
begin
  select coalesce(sum(amount), 0) into v_sub from public.invoice_items where invoice_id = p_invoice;
  update public.invoice_taxes set amount = round(v_sub * rate / 100, 2) where invoice_id = p_invoice;
  update public.invoices set subtotal = v_sub,
    tax_total = (select coalesce(sum(amount), 0) from public.invoice_taxes where invoice_id = p_invoice),
    total = v_sub + (select coalesce(sum(amount), 0) from public.invoice_taxes where invoice_id = p_invoice)
   where id = p_invoice and status = 'draft';
end $$;

create or replace function app.guard_invoice_child() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_inv uuid := coalesce(new.invoice_id, old.invoice_id);
begin
  if tg_op <> 'DELETE' or exists (select 1 from public.invoices where id = v_inv) then
    if (select status from public.invoices where id = v_inv) <> 'draft' then
      raise exception 'an issued invoice cannot change; issue a credit note instead' using errcode = '42501';
    end if;
  end if;
  return coalesce(new, old);
end $$;
create or replace function app.invoice_child_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.recalc_invoice(coalesce(new.invoice_id, old.invoice_id));
  return null;
end $$;
create trigger invoice_items_guard before insert or update or delete on public.invoice_items for each row execute function app.guard_invoice_child();
create trigger invoice_taxes_guard before insert or update or delete on public.invoice_taxes for each row execute function app.guard_invoice_child();
create trigger invoice_items_recalc after insert or update or delete on public.invoice_items for each row execute function app.invoice_child_changed();
create trigger invoice_taxes_recalc after insert or delete on public.invoice_taxes for each row execute function app.invoice_child_changed();

create or replace function app.invoice_tax_snapshot() returns trigger
language plpgsql security definer set search_path = '' as $$
declare r public.tax_rules;
begin
  select * into r from public.tax_rules where id = new.tax_rule_id;
  if not r.active then raise exception 'that tax rule is not active' using errcode = '22023'; end if;
  new.name := r.name; new.rate := r.rate;
  return new;
end $$;
create trigger invoice_taxes_snapshot before insert on public.invoice_taxes for each row execute function app.invoice_tax_snapshot();

-- Issued invoices are immutable except for payment/credit bookkeeping done by the RPCs below.
create or replace function app.guard_invoice() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_rpc boolean := coalesce(current_setting('nexora.invoice_rpc', true), '') = coalesce(new.id, old.id)::text;
begin
  if tg_op = 'DELETE' then
    if old.status <> 'draft' then raise exception 'only draft invoices can be deleted' using errcode = '42501'; end if;
    return old;
  end if;
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.number is not null or new.amount_paid <> 0 or new.credited <> 0 then
      raise exception 'an invoice starts as a draft' using errcode = '42501';
    end if;
    return new;
  end if;
  if v_rpc then return new; end if;
  if old.status <> 'draft' then raise exception 'an issued invoice cannot change; issue a credit note instead' using errcode = '42501'; end if;
  if new.status <> 'draft' or new.number is distinct from old.number or new.amount_paid <> old.amount_paid or new.credited <> old.credited
     or new.billing_snapshot is distinct from old.billing_snapshot or new.issued_at is distinct from old.issued_at then
    raise exception 'use Issue invoice' using errcode = '42501';
  end if;
  if (new.subtotal, new.tax_total, new.total) is distinct from (old.subtotal, old.tax_total, old.total)
     and pg_trigger_depth() <= 1 then
    raise exception 'totals are calculated from the lines' using errcode = '42501';
  end if;
  return new;
end $$;
create trigger invoices_guard before insert or update or delete on public.invoices for each row execute function app.guard_invoice();

-- Draft from the commercial record: one-time → accepted quotation lines; retainer → the period's
-- recurring lines (pricing model monthly in the accepted quotation). A person reviews before issue.
create or replace function public.create_invoice_draft(p_engagement uuid, p_period uuid default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.engagements; v_snap jsonb; it jsonb; v_id uuid; p public.retainer_periods; i int := 0; v_label text;
begin
  if not (app.is_staff() and app.has_permission('finance.write')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into e from public.engagements where id = p_engagement;
  if not found or not app.can_read_client(e.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if e.status in ('draft', 'commercial_review', 'sent') then raise exception 'invoice once the engagement is signed' using errcode = '22023'; end if;
  select snapshot into v_snap from public.quotations where id = e.quotation_id and status = 'accepted';
  if e.type = 'retainer' then
    if p_period is null then raise exception 'choose the retainer period to bill' using errcode = '22023'; end if;
    select * into p from public.retainer_periods where id = p_period and engagement_id = p_engagement;
    if not found then raise exception 'that period belongs to another engagement' using errcode = '22023'; end if;
    v_label := ' (' || to_char(p.start_date, 'DD Mon YYYY') || ' – ' || to_char(p.end_date, 'DD Mon YYYY') || ')';
  end if;
  insert into public.invoices (client_id, engagement_id, period_id, payment_terms, created_by)
  values (e.client_id, e.id, p_period, (select default_payment_terms from public.org_profile), auth.uid()) returning id into v_id;
  if v_snap is not null then
    for it in select * from jsonb_array_elements(v_snap->'items') loop
      continue when (it->>'complimentary')::boolean is true;
      continue when e.type = 'retainer' and it->>'pricing_model' <> 'monthly';
      i := i + 1;
      -- One line per agreed item at its agreed line total (discounts already applied), so the
      -- invoice matches the accepted quotation exactly. Retainers bill each monthly item once per period.
      insert into public.invoice_items (invoice_id, position, description, quantity, unit_price)
      values (v_id, i,
              (it->>'name') || case when e.type = 'one_time' and coalesce((it->>'quantity')::numeric, 1) <> 1
                                    then ' × ' || trim(to_char((it->>'quantity')::numeric, 'FM999999990.##')) || coalesce(' ' || (it->>'unit_label'), '') else '' end
                            || coalesce(v_label, ''),
              1, coalesce((it->>'line_total')::numeric, 0));
    end loop;
  end if;
  perform app.log_audit('invoice_draft_created', 'invoices', v_id::text, jsonb_build_object('engagement', p_engagement, 'period', p_period, 'lines', i));
  return v_id;
end $$;

-- A person issues the invoice: number per financial year, billing snapshot frozen, then immutable.
create or replace function public.issue_invoice(p_id uuid, p_issue_date date, p_due_date date) returns text
language plpgsql security definer set search_path = '' as $$
declare v public.invoices; c public.clients; o public.org_profile; v_fy text; v_no int; v_number text;
begin
  if not (app.is_staff() and app.has_permission('finance.write')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from public.invoices where id = p_id for update;
  if not found or not app.can_read_client(v.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status <> 'draft' then raise exception 'already issued' using errcode = '22023'; end if;
  if not exists (select 1 from public.invoice_items where invoice_id = p_id) then raise exception 'add at least one line' using errcode = '22023'; end if;
  if v.total <= 0 then raise exception 'the invoice total must be above zero' using errcode = '22023'; end if;
  if p_due_date < p_issue_date then raise exception 'the due date is before the issue date' using errcode = '22023'; end if;
  select * into c from public.clients where id = v.client_id;
  select * into o from public.org_profile;
  if c.legal_name is null or c.billing_address is null then raise exception 'add the client''s legal name and billing address first' using errcode = '22023'; end if;
  if c.po_required and coalesce(trim(v.po_number), '') = '' then raise exception 'this client needs a purchase order number on the invoice' using errcode = '22023'; end if;
  if v.tax_total > 0 and o.tax_id is null then raise exception 'add BBM''s tax registration in Organisation details before charging tax' using errcode = '22023'; end if;
  v_fy := case when extract(month from p_issue_date) >= 4 then to_char(p_issue_date, 'YY') || '-' || to_char(p_issue_date + interval '1 year', 'YY')
               else to_char(p_issue_date - interval '1 year', 'YY') || '-' || to_char(p_issue_date, 'YY') end;
  insert into public.invoice_counters (fy, last_no) values (v_fy, 1)
    on conflict (fy) do update set last_no = public.invoice_counters.last_no + 1 returning last_no into v_no;
  v_number := o.invoice_prefix || '/' || v_fy || '/' || lpad(v_no::text, 4, '0');
  perform set_config('nexora.invoice_rpc', p_id::text, true);
  update public.invoices set status = 'issued', number = v_number, issue_date = p_issue_date, due_date = p_due_date,
    issued_by = auth.uid(), issued_at = now(),
    billing_snapshot = jsonb_build_object(
      'seller', jsonb_build_object('brand_name', o.brand_name, 'tagline', o.tagline, 'website', o.website, 'legal_name', o.legal_name, 'address', o.address, 'tax_id_label', o.tax_id_label, 'tax_id', o.tax_id,
                                   'email', o.email, 'phone', o.phone, 'payment_instructions', o.payment_instructions),
      'buyer', jsonb_build_object('legal_name', c.legal_name, 'billing_address', c.billing_address, 'gstin', c.gstin, 'pan', c.pan))
   where id = p_id;
  perform set_config('nexora.invoice_rpc', '', true);
  perform app.log_audit('invoice_issued', 'invoices', p_id::text, jsonb_build_object('number', v_number, 'total', v.total));
  return v_number;
end $$;

create or replace function public.void_invoice(p_id uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare v public.invoices;
begin
  if not (app.is_staff() and app.has_permission('finance.write')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from public.invoices where id = p_id for update;
  if not found or not app.can_read_client(v.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status <> 'issued' or v.amount_paid > 0 or v.credited > 0 then raise exception 'only an issued invoice with no payments or credits can be voided; issue a credit note instead' using errcode = '22023'; end if;
  if length(coalesce(trim(p_reason), '')) < 5 then raise exception 'give the reason' using errcode = '22023'; end if;
  perform set_config('nexora.invoice_rpc', p_id::text, true);
  update public.invoices set status = 'void', void_reason = p_reason where id = p_id;
  perform set_config('nexora.invoice_rpc', '', true);
  perform app.log_audit('invoice_voided', 'invoices', p_id::text, jsonb_build_object('reason', p_reason));
end $$;

create or replace function app.refresh_invoice_status(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform set_config('nexora.invoice_rpc', p_id::text, true);
  update public.invoices i set
    amount_paid = coalesce((select sum(a.amount) from public.payment_allocations a where a.invoice_id = i.id), 0),
    credited = coalesce((select sum(cn.amount) from public.credit_notes cn where cn.invoice_id = i.id), 0)
   where i.id = p_id;
  update public.invoices set status = case when balance <= 0 then 'paid' when amount_paid > 0 or credited > 0 then 'partially_paid' else 'issued' end
   where id = p_id and status in ('issued', 'partially_paid', 'paid');
  perform set_config('nexora.invoice_rpc', '', true);
end $$;

-- ---------------------------------------------------------------- payments (from evidence only)
create sequence public.receipt_number_seq;
create table public.payments (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  receipt_number text unique not null,
  received_on date not null,
  amount numeric(14, 2) not null check (amount > 0),
  method text not null check (method in ('bank_transfer', 'upi', 'cheque', 'cash', 'card', 'gateway', 'other')),
  reference text not null check (length(trim(reference)) >= 3),       -- UTR, cheque no., gateway id
  evidence text not null check (length(trim(evidence)) >= 5),         -- bank statement line, remittance advice
  tds_amount numeric(14, 2) not null default 0 check (tds_amount >= 0), -- recorded only when the client deducted it
  recorded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create trigger payments_immutable before update or delete on public.payments for each row execute function app.forbid_change();
create trigger payments_audit after insert on public.payments for each row execute function app.audit_row('amount', 'reference', 'method');

create table public.payment_allocations (
  payment_id uuid not null references public.payments(id) on delete restrict,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  amount numeric(14, 2) not null check (amount > 0),
  primary key (payment_id, invoice_id)
);
create trigger payment_allocations_immutable before update or delete on public.payment_allocations for each row execute function app.forbid_change();

-- Record a payment and allocate it. Only people with payments.reconcile; AI and email cannot call this.
create or replace function public.record_payment(p_client uuid, p_received_on date, p_amount numeric, p_method text, p_reference text,
  p_evidence text, p_allocations jsonb, p_tds numeric default 0) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_id uuid; a jsonb; v_inv public.invoices; v_alloc numeric := 0;
begin
  if not (app.is_staff() and app.has_permission('payments.reconcile')) then raise exception 'not allowed' using errcode = '42501'; end if;
  if not app.can_read_client(p_client) then raise exception 'not allowed' using errcode = '42501'; end if;
  if p_received_on > (now() at time zone 'Asia/Kolkata')::date then raise exception 'the payment date is in the future' using errcode = '22023'; end if;
  insert into public.payments (client_id, receipt_number, received_on, amount, method, reference, evidence, tds_amount, recorded_by)
  values (p_client, 'BBM-R-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.receipt_number_seq')::text, 4, '0'),
          p_received_on, p_amount, p_method, p_reference, p_evidence, coalesce(p_tds, 0), auth.uid())
  returning id into v_id;
  for a in select * from jsonb_array_elements(coalesce(p_allocations, '[]'::jsonb)) loop
    select * into v_inv from public.invoices where id = (a->>'invoice_id')::uuid for update;
    if not found or v_inv.client_id <> p_client then raise exception 'an allocation points at another client''s invoice' using errcode = '22023'; end if;
    if v_inv.status not in ('issued', 'partially_paid') then raise exception 'invoice % is not open', coalesce(v_inv.number, 'draft') using errcode = '22023'; end if;
    if (a->>'amount')::numeric > v_inv.balance then raise exception 'allocation to % is more than its balance', v_inv.number using errcode = '22023'; end if;
    insert into public.payment_allocations (payment_id, invoice_id, amount) values (v_id, v_inv.id, (a->>'amount')::numeric);
    v_alloc := v_alloc + (a->>'amount')::numeric;
    perform app.refresh_invoice_status(v_inv.id);
  end loop;
  if v_alloc > p_amount + coalesce(p_tds, 0) then raise exception 'allocations are more than the payment' using errcode = '22023'; end if;
  perform app.log_audit('payment_recorded', 'payments', v_id::text, jsonb_build_object('amount', p_amount, 'allocated', v_alloc, 'reference', p_reference));
  return v_id;
end $$;

-- Allocate an unallocated balance of an earlier payment later.
create or replace function public.allocate_payment(p_payment uuid, p_invoice uuid, p_amount numeric) returns void
language plpgsql security definer set search_path = '' as $$
declare p public.payments; v_inv public.invoices; v_used numeric;
begin
  if not (app.is_staff() and app.has_permission('payments.reconcile')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into p from public.payments where id = p_payment;
  select * into v_inv from public.invoices where id = p_invoice for update;
  if p.id is null or v_inv.id is null or p.client_id <> v_inv.client_id or not app.can_read_client(p.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select coalesce(sum(amount), 0) into v_used from public.payment_allocations where payment_id = p_payment;
  if p_amount <= 0 or v_used + p_amount > p.amount + p.tds_amount then raise exception 'that is more than the unallocated amount' using errcode = '22023'; end if;
  if v_inv.status not in ('issued', 'partially_paid') or p_amount > v_inv.balance then raise exception 'that is more than the invoice balance' using errcode = '22023'; end if;
  insert into public.payment_allocations (payment_id, invoice_id, amount) values (p_payment, p_invoice, p_amount);
  perform app.refresh_invoice_status(p_invoice);
end $$;

-- ---------------------------------------------------------------- credit notes
create sequence public.credit_note_seq;
create table public.credit_notes (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  number text unique not null,
  amount numeric(14, 2) not null check (amount > 0),
  reason text not null check (length(trim(reason)) >= 5),
  issued_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create trigger credit_notes_immutable before update or delete on public.credit_notes for each row execute function app.forbid_change();

create or replace function public.issue_credit_note(p_invoice uuid, p_amount numeric, p_reason text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v public.invoices; v_id uuid;
begin
  if not (app.is_staff() and app.has_permission('finance.write')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into v from public.invoices where id = p_invoice for update;
  if not found or not app.can_read_client(v.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if v.status not in ('issued', 'partially_paid') then raise exception 'credit notes apply to open issued invoices' using errcode = '22023'; end if;
  if p_amount > v.balance then raise exception 'the credit is more than the balance' using errcode = '22023'; end if;
  insert into public.credit_notes (invoice_id, number, amount, reason, issued_by)
  values (p_invoice, 'BBM-CN-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.credit_note_seq')::text, 4, '0'), p_amount, p_reason, auth.uid())
  returning id into v_id;
  perform app.refresh_invoice_status(p_invoice);
  perform app.log_audit('credit_note_issued', 'invoices', p_invoice::text, jsonb_build_object('amount', p_amount, 'reason', p_reason));
  return v_id;
end $$;

-- ---------------------------------------------------------------- expenses, tools, contractor payouts
create table public.expenses (
  id uuid primary key default gen_random_uuid(),
  spent_on date not null,
  category text not null check (category in ('vendor_bill', 'subscription', 'media_spend', 'travel', 'production', 'office', 'other')),
  vendor text not null check (length(trim(vendor)) between 1 and 200),
  description text,
  amount numeric(14, 2) not null check (amount > 0),
  tax_amount numeric(14, 2) not null default 0 check (tax_amount >= 0),
  engagement_id uuid references public.engagements(id) on delete restrict,   -- set = direct cost; empty = overhead
  reference text,
  evidence text,
  recorded_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now()
);
create trigger expenses_audit after insert or update on public.expenses for each row execute function app.audit_row('amount', 'engagement_id', 'category');

create table public.tool_subscriptions (
  id uuid primary key default gen_random_uuid(),
  vendor text not null,
  plan text,
  monthly_cost numeric(12, 2) check (monthly_cost is null or monthly_cost >= 0),
  billing_cycle text not null default 'monthly' check (billing_cycle in ('monthly', 'quarterly', 'yearly')),
  renewal_date date,
  seats int check (seats is null or seats >= 0),
  users text,
  limits text,
  usage_source text not null default 'manual' check (usage_source in ('manual', 'csv', 'api')),
  status text not null default 'active' check (status in ('active', 'cancelled')),
  notes text,
  created_at timestamptz not null default now()
);
create table public.tool_allocations (
  subscription_id uuid not null references public.tool_subscriptions(id) on delete cascade,
  engagement_id uuid not null references public.engagements(id) on delete cascade,
  share_percent numeric(5, 2) not null check (share_percent > 0 and share_percent <= 100),
  primary key (subscription_id, engagement_id)
);

create table public.manpower_payments (
  id uuid primary key default gen_random_uuid(),
  manpower_id uuid not null references public.manpower(id) on delete restrict,
  paid_on date not null,
  amount numeric(12, 2) not null check (amount > 0),
  reference text not null check (length(trim(reference)) >= 3),
  recorded_by uuid not null references public.profiles(id),
  created_at timestamptz not null default now()
);
create trigger manpower_payments_immutable before update or delete on public.manpower_payments for each row execute function app.forbid_change();
alter table public.payable_hours add column manpower_payment_id uuid references public.manpower_payments(id) on delete restrict;

create or replace function public.pay_contractor(p_manpower uuid, p_payable_ids uuid[], p_paid_on date, p_reference text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare v_total numeric; v_n int; v_id uuid;
begin
  if not (app.is_staff() and app.has_permission('people.costs') and app.has_permission('finance.write')) then raise exception 'not allowed' using errcode = '42501'; end if;
  select count(*), sum(amount) into v_n, v_total from public.payable_hours
   where id = any(p_payable_ids) and manpower_id = p_manpower and status = 'unpaid';
  if v_n <> coalesce(array_length(p_payable_ids, 1), 0) or v_n = 0 then raise exception 'choose unpaid hours of this person' using errcode = '22023'; end if;
  if exists (select 1 from public.payable_hours where id = any(p_payable_ids) and rate is null) then raise exception 'some hours have no agreed rate' using errcode = '22023'; end if;
  insert into public.manpower_payments (manpower_id, paid_on, amount, reference, recorded_by) values (p_manpower, p_paid_on, v_total, p_reference, auth.uid()) returning id into v_id;
  update public.payable_hours set status = 'paid', paid_reference = p_reference, manpower_payment_id = v_id where id = any(p_payable_ids);
  perform app.log_audit('contractor_paid', 'manpower_payments', v_id::text, jsonb_build_object('amount', v_total, 'entries', v_n));
  return v_id;
end $$;

-- ---------------------------------------------------------------- profitability (restricted)
create or replace function public.engagement_finance(p_engagement uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare e public.engagements; v_quoted numeric; v_cost jsonb; v_direct numeric; v_tools numeric;
begin
  if not (app.is_staff() and (app.has_permission('finance.read') or app.has_permission('pricing.internal'))) then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into e from public.engagements where id = p_engagement;
  if not found or not app.can_read_client(e.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  select (snapshot->>'total')::numeric into v_quoted from public.quotations where id = e.quotation_id and status = 'accepted';
  select coalesce(sum(amount), 0) into v_direct from public.expenses where engagement_id = p_engagement;
  select coalesce(sum(s.monthly_cost * a.share_percent / 100), 0) into v_tools
    from public.tool_allocations a join public.tool_subscriptions s on s.id = a.subscription_id where a.engagement_id = p_engagement and s.status = 'active';
  -- manpower cost as in engagement_cost_summary, computed here so finance without people.costs still sees the total only
  with h as (select te.manpower_id, sum(te.hours) hours from public.timesheet_entries te where te.engagement_id = p_engagement and te.status = 'approved' group by 1)
  select jsonb_build_object('hours', coalesce(sum(h.hours), 0),
    'cost', coalesce(sum(round(h.hours * case when m.kind = 'contract' then mc.hourly_rate when mc.productive_hours_per_month > 0 then mc.monthly_cost / mc.productive_hours_per_month end, 2)), 0),
    'missing', count(*) filter (where case when m.kind = 'contract' then mc.hourly_rate when mc.productive_hours_per_month > 0 then mc.monthly_cost / mc.productive_hours_per_month end is null))
    into v_cost from h join public.manpower m on m.id = h.manpower_id left join public.manpower_costs mc on mc.manpower_id = m.id;
  return jsonb_build_object(
    'quoted', v_quoted,
    'invoiced', (select coalesce(sum(total), 0) from public.invoices where engagement_id = p_engagement and status in ('issued', 'partially_paid', 'paid')),
    'credited', (select coalesce(sum(credited), 0) from public.invoices where engagement_id = p_engagement and status <> 'void'),
    'received', (select coalesce(sum(amount_paid), 0) from public.invoices where engagement_id = p_engagement and status <> 'void'),
    'outstanding', (select coalesce(sum(balance), 0) from public.invoices where engagement_id = p_engagement and status in ('issued', 'partially_paid')),
    'direct_expenses', v_direct,
    'tool_cost_monthly', v_tools,
    'manpower_hours', (v_cost->>'hours')::numeric,
    'manpower_cost', (v_cost->>'cost')::numeric,
    'manpower_rates_missing', (v_cost->>'missing')::int,
    'contribution', (select coalesce(sum(total - tax_total - credited), 0) from public.invoices where engagement_id = p_engagement and status in ('issued', 'partially_paid', 'paid'))
                    - v_direct - (v_cost->>'cost')::numeric);
end $$;

-- ---------------------------------------------------------------- RLS
alter table public.tax_rules enable row level security;
alter table public.invoice_counters enable row level security;
alter table public.invoices enable row level security;
alter table public.invoice_items enable row level security;
alter table public.invoice_taxes enable row level security;
alter table public.payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.credit_notes enable row level security;
alter table public.expenses enable row level security;
alter table public.tool_subscriptions enable row level security;
alter table public.tool_allocations enable row level security;
alter table public.manpower_payments enable row level security;

create or replace function app.can_read_invoice(p_client uuid, p_status text) returns boolean
language sql stable security definer set search_path = '' as $$
  select (app.is_staff() and app.has_permission('finance.read') and app.can_read_client(p_client))
      or (p_client = app.current_client_id() and p_status in ('issued', 'partially_paid', 'paid'))
$$;

create policy tax_rules_select on public.tax_rules for select to authenticated using (app.is_staff() and (app.has_permission('finance.read') or app.has_permission('settings.manage')));
create policy tax_rules_write on public.tax_rules for all to authenticated
  using (app.is_staff() and app.has_permission('settings.manage')) with check (app.is_staff() and app.has_permission('settings.manage'));

create policy invoices_select on public.invoices for select to authenticated using (app.can_read_invoice(client_id, status));
create policy invoices_insert on public.invoices for insert to authenticated
  with check (app.is_staff() and app.has_permission('finance.write') and app.can_read_client(client_id) and created_by = auth.uid());
create policy invoices_update on public.invoices for update to authenticated
  using (app.is_staff() and app.has_permission('finance.write') and app.can_read_client(client_id))
  with check (app.is_staff() and app.has_permission('finance.write') and app.can_read_client(client_id));
create policy invoices_delete on public.invoices for delete to authenticated
  using (app.is_staff() and app.has_permission('finance.write') and app.can_read_client(client_id));

create policy invoice_items_select on public.invoice_items for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and app.can_read_invoice(i.client_id, i.status)));
create policy invoice_items_write on public.invoice_items for all to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and app.is_staff() and app.has_permission('finance.write') and app.can_read_client(i.client_id)))
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and app.is_staff() and app.has_permission('finance.write') and app.can_read_client(i.client_id)));
create policy invoice_taxes_select on public.invoice_taxes for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and app.can_read_invoice(i.client_id, i.status)));
create policy invoice_taxes_write on public.invoice_taxes for all to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and app.is_staff() and app.has_permission('finance.write') and app.can_read_client(i.client_id)))
  with check (exists (select 1 from public.invoices i where i.id = invoice_id and app.is_staff() and app.has_permission('finance.write') and app.can_read_client(i.client_id)));

create policy payments_select on public.payments for select to authenticated
  using ((app.is_staff() and app.has_permission('finance.read') and app.can_read_client(client_id)) or client_id = app.current_client_id());
create policy allocations_select on public.payment_allocations for select to authenticated
  using (exists (select 1 from public.payments p where p.id = payment_id));
create policy credit_notes_select on public.credit_notes for select to authenticated
  using (exists (select 1 from public.invoices i where i.id = invoice_id and app.can_read_invoice(i.client_id, i.status)));

create policy expenses_select on public.expenses for select to authenticated using (app.is_staff() and app.has_permission('finance.read'));
create policy expenses_write on public.expenses for all to authenticated
  using (app.is_staff() and app.has_permission('finance.write')) with check (app.is_staff() and app.has_permission('finance.write'));
create policy tools_select on public.tool_subscriptions for select to authenticated using (app.is_staff() and (app.has_permission('tools.manage') or app.has_permission('finance.read')));
create policy tools_write on public.tool_subscriptions for all to authenticated
  using (app.is_staff() and app.has_permission('tools.manage')) with check (app.is_staff() and app.has_permission('tools.manage'));
create policy tool_alloc_select on public.tool_allocations for select to authenticated using (app.is_staff() and (app.has_permission('tools.manage') or app.has_permission('finance.read')));
create policy tool_alloc_write on public.tool_allocations for all to authenticated
  using (app.is_staff() and app.has_permission('tools.manage')) with check (app.is_staff() and app.has_permission('tools.manage'));
create policy manpower_payments_select on public.manpower_payments for select to authenticated using (app.is_staff() and app.has_permission('people.costs'));

grant select, insert, update, delete on public.tax_rules, public.invoices, public.invoice_items, public.invoice_taxes,
  public.expenses, public.tool_subscriptions, public.tool_allocations to authenticated;
grant select on public.payments, public.payment_allocations, public.credit_notes, public.manpower_payments to authenticated;
grant all on public.tax_rules, public.invoice_counters, public.invoices, public.invoice_items, public.invoice_taxes, public.payments,
  public.payment_allocations, public.credit_notes, public.expenses, public.tool_subscriptions, public.tool_allocations, public.manpower_payments to service_role;

revoke execute on function public.create_invoice_draft(uuid, uuid), public.issue_invoice(uuid, date, date), public.void_invoice(uuid, text),
  public.record_payment(uuid, date, numeric, text, text, text, jsonb, numeric), public.allocate_payment(uuid, uuid, numeric),
  public.issue_credit_note(uuid, numeric, text), public.pay_contractor(uuid, uuid[], date, text), public.engagement_finance(uuid) from public, anon;
grant execute on function public.create_invoice_draft(uuid, uuid), public.issue_invoice(uuid, date, date), public.void_invoice(uuid, text),
  public.record_payment(uuid, date, numeric, text, text, text, jsonb, numeric), public.allocate_payment(uuid, uuid, numeric),
  public.issue_credit_note(uuid, numeric, text), public.pay_contractor(uuid, uuid[], date, text), public.engagement_finance(uuid) to authenticated, service_role;
