-- Phase 5: client conversion, client profile and contacts, BBM-uploaded agreement
-- templates, agreements generated from accepted quotations, signature requests
-- (manual provider now, eSign adapters later) and onboarding checklists.

-- ---------------------------------------------------------------- client profile
create type public.entity_type as enum (
  'individual', 'proprietorship', 'partnership', 'llp', 'private_limited', 'public_limited', 'trust_society', 'government', 'other');

alter table public.clients
  add column legal_name text check (legal_name is null or length(trim(legal_name)) between 1 and 300),
  add column entity_type public.entity_type,
  add column gst_registered boolean,
  add column gstin text check (gstin is null or gstin ~ '^[0-9]{2}[A-Z0-9]{13}$'),
  add column pan text check (pan is null or pan ~ '^[A-Z]{5}[0-9]{4}[A-Z]$'),
  add column po_required boolean not null default false,
  add column billing_address text check (billing_address is null or length(billing_address) <= 1000),
  add column website text,
  add column social_links text check (social_links is null or length(social_links) <= 2000),
  add column lead_id uuid references public.leads(id) on delete set null,
  add column source_quotation_id uuid references public.quotations(id) on delete set null;
create unique index clients_source_quotation on public.clients (source_quotation_id) where source_quotation_id is not null;

drop trigger clients_audit on public.clients;
create trigger clients_audit after insert or update or delete on public.clients
  for each row execute function app.audit_row('display_name', 'legal_name', 'status', 'account_manager_id', 'archived_at', 'entity_type', 'gstin', 'pan');

create table public.client_contacts (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  full_name text not null check (length(trim(full_name)) between 1 and 200),
  designation text check (designation is null or length(designation) <= 120),
  email text check (email is null or email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  phone_e164 text check (phone_e164 is null or phone_e164 ~ '^\+[1-9][0-9]{6,14}$'),
  is_signatory boolean not null default false,
  is_billing boolean not null default false,
  is_primary boolean not null default false,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create index client_contacts_client on public.client_contacts (client_id);
create trigger client_contacts_updated_at before update on public.client_contacts
  for each row execute function app.set_updated_at();
create trigger client_contacts_audit after insert or update on public.client_contacts
  for each row execute function app.audit_row('full_name', 'email', 'is_signatory', 'is_billing', 'archived_at');

-- Convert an accepted quotation into a client. Idempotent per quotation.
create or replace function public.convert_to_client(p_quotation_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare q public.quotations; o public.opportunities; l public.leads; v_client uuid;
begin
  select * into q from public.quotations where id = p_quotation_id;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into o from public.opportunities where id = q.opportunity_id;
  if not app.can_write_opportunity(o.id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if q.status <> 'accepted' then raise exception 'only an accepted quotation converts to a client' using errcode = '22023'; end if;
  select id into v_client from public.clients where source_quotation_id = q.id;
  if v_client is not null then return v_client; end if;
  if o.client_id is not null then
    v_client := o.client_id;
  else
    select * into l from public.leads where id = o.lead_id;
    insert into public.clients (display_name, status, account_manager_id, created_by, lead_id, source_quotation_id, website)
    values (coalesce(nullif(trim(l.company_name), ''), nullif(trim(l.contact_name), ''), o.title), 'onboarding',
            coalesce(o.owner_id, auth.uid()), auth.uid(), l.id, q.id, l.website)
    returning id into v_client;
    if l.contact_name is not null then
      insert into public.client_contacts (client_id, full_name, email, phone_e164, is_primary, created_by)
      values (v_client, l.contact_name, l.email, l.phone_e164, true, auth.uid());
    end if;
    update public.opportunities set client_id = v_client, stage = 'won' where id = o.id;
    update public.leads set client_id = v_client, status = 'converted' where id = l.id;
  end if;
  perform app.log_audit('client_converted', 'clients', v_client::text, jsonb_build_object('quotation_id', q.id, 'opportunity_id', o.id));
  return v_client;
end $$;

-- ---------------------------------------------------------------- templates
-- BBM's own legal text. NEXORA never writes clauses; it only fills placeholders
-- such as {{client.legal_name}} from verified records.
create table public.document_templates (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('mou', 'agreement', 'sow', 'nda')),
  name text not null check (length(trim(name)) between 1 and 200),
  version int not null default 1 check (version >= 1),
  body text not null check (length(body) between 1 and 200000),
  status text not null default 'draft' check (status in ('draft', 'active', 'retired')),
  notes text,
  created_by uuid references public.profiles(id) on delete set null,
  activated_by uuid references public.profiles(id) on delete set null,
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, name, version)
);
create trigger document_templates_updated_at before update on public.document_templates
  for each row execute function app.set_updated_at();
create trigger document_templates_audit after insert or update on public.document_templates
  for each row execute function app.audit_row('kind', 'name', 'version', 'status');

create or replace function app.guard_template() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft' and (new.body is distinct from old.body or new.kind is distinct from old.kind
      or new.name is distinct from old.name or new.version is distinct from old.version) then
    raise exception 'an active or retired template is immutable; create a new version' using errcode = '42501';
  end if;
  if old.status = 'retired' and new.status <> 'retired' then
    raise exception 'a retired template cannot be reactivated' using errcode = '42501';
  end if;
  if new.status = 'active' and old.status = 'draft' then
    new.activated_by := auth.uid(); new.activated_at := now();
  end if;
  return new;
end $$;
create trigger document_templates_guard before update on public.document_templates
  for each row execute function app.guard_template();

-- ---------------------------------------------------------------- agreements
create table public.agreements (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  quotation_id uuid not null references public.quotations(id) on delete restrict,
  template_id uuid not null references public.document_templates(id) on delete restrict,
  kind text not null check (kind in ('mou', 'agreement', 'sow', 'nda')),
  title text not null check (length(trim(title)) between 1 and 300),
  number text unique,
  body text not null check (length(body) between 1 and 300000),
  content_sha256 text check (content_sha256 is null or content_sha256 ~ '^[0-9a-f]{64}$'),
  status text not null default 'draft' check (status in ('draft', 'approved', 'sent_for_signature', 'signed', 'void')),
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  signed_at timestamptz,
  void_reason text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint void_needs_reason check (status <> 'void' or length(coalesce(trim(void_reason), '')) > 0),
  constraint approved_has_hash check (status = 'draft' or content_sha256 is not null)
);
create index agreements_client on public.agreements (client_id);
create trigger agreements_updated_at before update on public.agreements
  for each row execute function app.set_updated_at();
create trigger agreements_audit after insert or update on public.agreements
  for each row execute function app.audit_row('number', 'status', 'approved_by', 'signed_at', 'void_reason');

create sequence public.agreement_number_seq;

create or replace function app.guard_agreement() returns trigger
language plpgsql set search_path = '' as $$
declare v_decision text := coalesce(current_setting('nexora.agreement_decision', true), '');
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' or new.number is not null or new.approved_by is not null or new.signed_at is not null then
      raise exception 'a new agreement starts as an unnumbered draft' using errcode = '42501';
    end if;
    if not exists (select 1 from public.quotations q where q.id = new.quotation_id and q.status = 'accepted') then
      raise exception 'an agreement needs an accepted quotation' using errcode = '23514';
    end if;
    if not exists (select 1 from public.document_templates t where t.id = new.template_id and t.status = 'active' and t.kind = new.kind) then
      raise exception 'an agreement needs an active template of the same kind' using errcode = '23514';
    end if;
    return new;
  end if;
  if old.status = 'signed' or old.status = 'void' then
    raise exception 'a signed or void agreement cannot change' using errcode = '42501';
  end if;
  if old.status <> 'draft' and (new.body is distinct from old.body or new.title is distinct from old.title
      or new.template_id is distinct from old.template_id or new.quotation_id is distinct from old.quotation_id
      or new.client_id is distinct from old.client_id or new.content_sha256 is distinct from old.content_sha256
      or new.number is distinct from old.number) then
    raise exception 'an approved agreement is immutable; void it and create a new one' using errcode = '42501';
  end if;
  if new.status is distinct from old.status then
    if v_decision <> new.id::text and not (old.status = 'approved' and new.status = 'sent_for_signature')
       and not (new.status = 'void' and old.status in ('draft', 'approved', 'sent_for_signature')) then
      raise exception 'agreement status % → % is not allowed here', old.status, new.status using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger agreements_guard before insert or update on public.agreements
  for each row execute function app.guard_agreement();

create or replace function public.approve_agreement(p_id uuid, p_sha256 text) returns text
language plpgsql security definer set search_path = '' as $$
declare a public.agreements; v_no text;
begin
  if not app.has_permission('agreements.approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into a from public.agreements where id = p_id for update;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status <> 'draft' then raise exception 'only a draft can be approved' using errcode = '22023'; end if;
  if a.body ~ '\{\{[^}]*\}\}' then raise exception 'fill every placeholder before approval' using errcode = '22023'; end if;
  if p_sha256 is null or p_sha256 !~ '^[0-9a-f]{64}$' then raise exception 'content hash required' using errcode = '22023'; end if;
  v_no := 'BBM-A-' || to_char(now() at time zone 'Asia/Kolkata', 'YYYY') || '-' || lpad(nextval('public.agreement_number_seq')::text, 4, '0');
  perform set_config('nexora.agreement_decision', p_id::text, true);
  update public.agreements set status = 'approved', number = v_no, content_sha256 = p_sha256,
    approved_by = auth.uid(), approved_at = now() where id = p_id;
  perform set_config('nexora.agreement_decision', '', true);
  perform app.log_audit('agreement_approved', 'agreements', p_id::text, jsonb_build_object('number', v_no, 'sha256', p_sha256));
  return v_no;
end $$;

-- ---------------------------------------------------------------- signatures
create table public.signature_requests (
  id uuid primary key default gen_random_uuid(),
  agreement_id uuid not null references public.agreements(id) on delete restrict,
  provider text not null default 'manual' check (provider in ('manual', 'esign')),
  external_request_id text,
  status text not null default 'requested' check (status in ('requested', 'signed', 'declined', 'expired', 'cancelled')),
  signer_name text not null check (length(trim(signer_name)) between 1 and 200),
  signer_email text check (signer_email is null or signer_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  signer_designation text,
  signed_content_sha256 text not null check (signed_content_sha256 ~ '^[0-9a-f]{64}$'),
  evidence text,
  signed_document_id uuid references public.documents(id) on delete restrict,
  requested_by uuid references public.profiles(id) on delete set null,
  requested_at timestamptz not null default now(),
  completed_by uuid references public.profiles(id) on delete set null,
  completed_at timestamptz,
  unique (provider, external_request_id)
);
create index signature_requests_agreement on public.signature_requests (agreement_id);
create trigger signature_requests_audit after insert or update on public.signature_requests
  for each row execute function app.audit_row('provider', 'status', 'signer_name', 'completed_at', 'signed_document_id');

create or replace function public.request_signature(p_agreement_id uuid, p_signer_name text, p_signer_email text, p_designation text) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.agreements; v_id uuid;
begin
  if not app.has_permission('agreements.write') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into a from public.agreements where id = p_agreement_id for update;
  if not found or not app.can_read_client(a.client_id) then raise exception 'not allowed' using errcode = '42501'; end if;
  if a.status not in ('approved', 'sent_for_signature') then raise exception 'only an approved agreement goes for signature' using errcode = '22023'; end if;
  if exists (select 1 from public.signature_requests where agreement_id = a.id and status = 'requested') then
    raise exception 'a signature request is already open' using errcode = '22023';
  end if;
  insert into public.signature_requests (agreement_id, provider, signer_name, signer_email, signer_designation, signed_content_sha256, requested_by)
  values (a.id, 'manual', p_signer_name, nullif(trim(p_signer_email), ''), nullif(trim(p_designation), ''), a.content_sha256, auth.uid())
  returning id into v_id;
  if a.status = 'approved' then update public.agreements set status = 'sent_for_signature' where id = a.id; end if;
  return v_id;
end $$;

-- Manual completion: a person records that the client signed the approved
-- version, with evidence and (when Storage is available) the signed copy.
create or replace function public.record_signature(p_request_id uuid, p_outcome text, p_evidence text, p_document_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare r public.signature_requests; a public.agreements;
begin
  if not app.has_permission('agreements.approve') then raise exception 'not allowed' using errcode = '42501'; end if;
  select * into r from public.signature_requests where id = p_request_id for update;
  if not found then raise exception 'not allowed' using errcode = '42501'; end if;
  if r.status <> 'requested' then raise exception 'this request is already closed' using errcode = '22023'; end if;
  if p_outcome not in ('signed', 'declined', 'cancelled') then raise exception 'unknown outcome' using errcode = '22023'; end if;
  if p_outcome = 'signed' and length(coalesce(trim(p_evidence), '')) < 5 then
    raise exception 'describe the signature evidence (signed copy received, date, from whom)' using errcode = '22023';
  end if;
  select * into a from public.agreements where id = r.agreement_id for update;
  if a.content_sha256 is distinct from r.signed_content_sha256 then
    raise exception 'the agreement changed after the request was made' using errcode = '22023';
  end if;
  update public.signature_requests set status = p_outcome, evidence = p_evidence, signed_document_id = p_document_id,
    completed_by = auth.uid(), completed_at = now() where id = r.id;
  if p_outcome = 'signed' then
    perform set_config('nexora.agreement_decision', a.id::text, true);
    update public.agreements set status = 'signed', signed_at = now() where id = a.id;
    perform set_config('nexora.agreement_decision', '', true);
  end if;
  perform app.log_audit('signature_' || p_outcome, 'agreements', a.id::text,
    jsonb_build_object('request_id', r.id, 'signer', r.signer_name, 'provider', r.provider, 'sha256', r.signed_content_sha256));
end $$;

-- ---------------------------------------------------------------- onboarding
create table public.onboarding_item_templates (
  key text primary key check (key ~ '^[a-z0-9_]{2,60}$'),
  label text not null,
  help text,
  kind text not null check (kind in ('text', 'file', 'link', 'confirm')),
  -- null = every client; otherwise the client's entity type must be listed
  entity_types public.entity_type[],
  -- conditions on client flags
  when_gst_registered boolean,
  when_po_required boolean,
  -- null = every engagement; otherwise at least one quoted service category must match (case-insensitive)
  service_categories text[],
  client_visible boolean not null default true,
  required boolean not null default true,
  position int not null default 100,
  active boolean not null default true
);

insert into public.onboarding_item_templates (key, label, help, kind, entity_types, when_gst_registered, when_po_required, service_categories, position) values
  ('legal_name', 'Legal business name', 'Exactly as registered.', 'text', null, null, null, null, 10),
  ('billing_address', 'Billing address', null, 'text', null, null, null, null, 20),
  ('contacts', 'Main contacts', 'Name, role, email and phone of the people we work with.', 'text', null, null, null, null, 30),
  ('authorised_signatory', 'Authorised signatory', 'Name and designation of the person who signs agreements.', 'text', null, null, null, null, 40),
  ('billing_contact', 'Billing contact', 'Who receives invoices.', 'text', null, null, null, null, 50),
  ('gst_certificate', 'GSTIN and GST certificate', 'Only because you told us you are GST registered.', 'file', null, true, null, null, 60),
  ('pan', 'PAN of the business', 'Needed for registered businesses.', 'text', array['proprietorship','partnership','llp','private_limited','public_limited','trust_society']::public.entity_type[], null, null, null, 70),
  ('purchase_order', 'Purchase order', 'Only because your organisation needs a PO.', 'file', null, null, true, null, 80),
  ('logo', 'Logo files', 'Vector (SVG/AI/EPS) or high-resolution PNG.', 'file', null, null, null, null, 90),
  ('brand_guidelines', 'Brand guidelines', 'Colours, fonts and usage rules, if you have them.', 'file', null, null, null, null, 100),
  ('product_info', 'Product or service information', 'Catalogues, price lists or key messages we may use.', 'file', null, null, null, null, 110),
  ('web_social_links', 'Website and social media links', null, 'link', null, null, null, null, 120),
  ('account_access', 'Required account access', 'Add us as a user or partner on the platforms listed in the agreement. Never send passwords here.', 'confirm', null, null, null, null, 130),
  ('audience', 'Target audience', 'Who you want to reach.', 'text', null, null, null, array['social media','marketing','ads','performance','seo','content'], 140),
  ('campaign_history', 'Past campaigns', 'What you have tried before and what worked.', 'text', null, null, null, array['social media','marketing','ads','performance','seo','content'], 150);
update public.onboarding_item_templates set required = false where key in ('brand_guidelines', 'campaign_history', 'product_info');

create table public.onboarding_checklists (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete restrict,
  status text not null default 'open' check (status in ('open', 'complete', 'cancelled')),
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);
create unique index onboarding_one_open on public.onboarding_checklists (client_id) where status = 'open';

create table public.onboarding_items (
  id uuid primary key default gen_random_uuid(),
  checklist_id uuid not null references public.onboarding_checklists(id) on delete restrict,
  template_key text references public.onboarding_item_templates(key),
  label text not null,
  help text,
  kind text not null check (kind in ('text', 'file', 'link', 'confirm')),
  required boolean not null default true,
  client_visible boolean not null default true,
  position int not null default 100,
  status text not null default 'pending' check (status in ('pending', 'submitted', 'verified', 'rejected', 'not_applicable')),
  value_text text check (value_text is null or length(value_text) <= 10000),
  document_id uuid references public.documents(id) on delete restrict,
  submitted_by uuid references public.profiles(id) on delete set null,
  submitted_at timestamptz,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  review_note text,
  updated_at timestamptz not null default now(),
  -- Passwords never belong in notes (spec §10).
  constraint no_passwords check (value_text is null or value_text !~* '(password|passwd|pwd|passcode|otp)\s*[:=]')
);
create index onboarding_items_checklist on public.onboarding_items (checklist_id, position);
create trigger onboarding_items_updated_at before update on public.onboarding_items
  for each row execute function app.set_updated_at();
create trigger onboarding_items_audit after update on public.onboarding_items
  for each row execute function app.audit_row('status', 'reviewed_by', 'document_id');

-- Clients may only submit their own answers; staff review.
create or replace function app.guard_onboarding_item() returns trigger
language plpgsql set search_path = '' as $$
begin
  if app.is_staff() then
    if new.status in ('verified', 'rejected', 'not_applicable') and new.status is distinct from old.status then
      new.reviewed_by := auth.uid(); new.reviewed_at := now();
    end if;
    if new.status = 'submitted' and old.status is distinct from 'submitted' then
      new.submitted_by := auth.uid(); new.submitted_at := now();
    end if;
    return new;
  end if;
  if not new.client_visible or old.status in ('verified', 'not_applicable')
     or new.status not in ('submitted') or new.label is distinct from old.label or new.kind is distinct from old.kind
     or new.required is distinct from old.required or new.checklist_id is distinct from old.checklist_id
     or new.review_note is distinct from old.review_note or new.reviewed_by is distinct from old.reviewed_by then
    raise exception 'clients can only submit answers' using errcode = '42501';
  end if;
  new.submitted_by := auth.uid(); new.submitted_at := now();
  return new;
end $$;
create trigger onboarding_items_guard before update on public.onboarding_items
  for each row execute function app.guard_onboarding_item();

-- Build the checklist from the client's entity type, flags and quoted services.
create or replace function public.generate_onboarding_checklist(p_client_id uuid) returns uuid
language plpgsql security definer set search_path = '' as $$
declare c public.clients; v_id uuid; v_cats text[];
begin
  if not app.has_permission('onboarding.manage') or not app.can_read_client(p_client_id) then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  select * into c from public.clients where id = p_client_id;
  if c.entity_type is null or c.gst_registered is null then
    raise exception 'set the client''s entity type and GST registration first' using errcode = '22023';
  end if;
  select id into v_id from public.onboarding_checklists where client_id = p_client_id and status = 'open';
  if v_id is not null then return v_id; end if;
  select coalesce(array_agg(distinct lower(s.category)), '{}') into v_cats
    from public.quotations q
    cross join lateral jsonb_array_elements(coalesce(q.snapshot -> 'items', '[]'::jsonb)) it
    join public.services s on s.id = nullif(it ->> 'service_id', '')::uuid
   where q.id = c.source_quotation_id;
  insert into public.onboarding_checklists (client_id, created_by) values (p_client_id, auth.uid()) returning id into v_id;
  insert into public.onboarding_items (checklist_id, template_key, label, help, kind, required, client_visible, position)
  select v_id, t.key, t.label, t.help, t.kind, t.required, t.client_visible, t.position
    from public.onboarding_item_templates t
   where t.active
     and (t.entity_types is null or c.entity_type = any (t.entity_types))
     and (t.when_gst_registered is null or t.when_gst_registered = c.gst_registered)
     and (t.when_po_required is null or t.when_po_required = c.po_required)
     and (t.service_categories is null or exists (
           select 1 from unnest(t.service_categories) sc, unnest(v_cats) qc where qc like '%' || sc || '%'));
  perform app.log_audit('onboarding_checklist_created', 'clients', p_client_id::text, jsonb_build_object('checklist_id', v_id, 'categories', v_cats));
  return v_id;
end $$;

-- ---------------------------------------------------------------- permissions
insert into public.role_permissions (role, permission)
select r::public.app_role, p from (values
  ('super_admin', 'agreements.read'), ('super_admin', 'agreements.write'), ('super_admin', 'agreements.approve'),
  ('super_admin', 'templates.manage'), ('super_admin', 'onboarding.manage'),
  ('admin', 'agreements.read'), ('admin', 'agreements.write'), ('admin', 'agreements.approve'),
  ('admin', 'templates.manage'), ('admin', 'onboarding.manage'),
  ('business_development', 'agreements.read'), ('business_development', 'agreements.write'), ('business_development', 'onboarding.manage'),
  ('project_manager', 'agreements.read'), ('project_manager', 'onboarding.manage'),
  ('finance', 'agreements.read')
) v(r, p) on conflict do nothing;

-- ---------------------------------------------------------------- RLS
alter table public.client_contacts enable row level security;
alter table public.document_templates enable row level security;
alter table public.agreements enable row level security;
alter table public.signature_requests enable row level security;
alter table public.onboarding_item_templates enable row level security;
alter table public.onboarding_checklists enable row level security;
alter table public.onboarding_items enable row level security;

create policy client_contacts_select on public.client_contacts for select to authenticated using (app.can_read_client(client_id));
create policy client_contacts_insert on public.client_contacts for insert to authenticated
  with check (app.is_staff() and app.can_read_client(client_id) and (app.has_permission('clients.write') or app.has_permission('onboarding.manage')));
create policy client_contacts_update on public.client_contacts for update to authenticated
  using (app.is_staff() and app.can_read_client(client_id) and (app.has_permission('clients.write') or app.has_permission('onboarding.manage')))
  with check (app.is_staff() and app.can_read_client(client_id));

-- Account managers with onboarding rights may complete their clients' profile.
create policy clients_update_onboarding on public.clients for update to authenticated
  using (app.has_permission('onboarding.manage') and app.can_read_client(id) and app.is_staff())
  with check (app.has_permission('onboarding.manage') and app.can_read_client(id));

create policy templates_select on public.document_templates for select to authenticated
  using (app.is_staff() and (app.has_permission('templates.manage') or (app.has_permission('agreements.read') and status = 'active')));
create policy templates_insert on public.document_templates for insert to authenticated
  with check (app.has_permission('templates.manage') and status = 'draft');
create policy templates_update on public.document_templates for update to authenticated
  using (app.has_permission('templates.manage')) with check (app.has_permission('templates.manage'));

create policy agreements_select on public.agreements for select to authenticated
  using ((app.is_staff() and app.has_permission('agreements.read') and app.can_read_client(client_id))
         or (client_id = app.current_client_id() and status in ('sent_for_signature', 'signed')));
create policy agreements_insert on public.agreements for insert to authenticated
  with check (app.is_staff() and app.has_permission('agreements.write') and app.can_read_client(client_id) and created_by = auth.uid());
create policy agreements_update on public.agreements for update to authenticated
  using (app.is_staff() and app.has_permission('agreements.write') and app.can_read_client(client_id))
  with check (app.is_staff() and app.has_permission('agreements.write') and app.can_read_client(client_id));

create policy signature_requests_select on public.signature_requests for select to authenticated
  using (exists (select 1 from public.agreements a where a.id = agreement_id and app.is_staff()
                 and app.has_permission('agreements.read') and app.can_read_client(a.client_id)));
-- No insert/update policies: only request_signature / record_signature change them.

create policy onboarding_templates_select on public.onboarding_item_templates for select to authenticated using (app.is_staff());
create policy onboarding_templates_manage on public.onboarding_item_templates for update to authenticated
  using (app.has_permission('templates.manage')) with check (app.has_permission('templates.manage'));

create policy onboarding_checklists_select on public.onboarding_checklists for select to authenticated
  using (app.can_read_client(client_id));
create policy onboarding_checklists_update on public.onboarding_checklists for update to authenticated
  using (app.is_staff() and app.has_permission('onboarding.manage') and app.can_read_client(client_id))
  with check (app.is_staff() and app.has_permission('onboarding.manage'));

create policy onboarding_items_select on public.onboarding_items for select to authenticated
  using (exists (select 1 from public.onboarding_checklists c where c.id = checklist_id and (
    (app.is_staff() and app.can_read_client(c.client_id))
    or (c.client_id = app.current_client_id() and client_visible))));
create policy onboarding_items_update on public.onboarding_items for update to authenticated
  using (exists (select 1 from public.onboarding_checklists c where c.id = checklist_id and c.status = 'open' and (
    (app.is_staff() and app.has_permission('onboarding.manage') and app.can_read_client(c.client_id))
    or (c.client_id = app.current_client_id() and client_visible))))
  with check (true);

grant select, insert, update on public.client_contacts, public.document_templates, public.agreements to authenticated;
grant select on public.signature_requests, public.onboarding_checklists, public.onboarding_items, public.onboarding_item_templates to authenticated;
grant update on public.onboarding_items, public.onboarding_checklists, public.onboarding_item_templates to authenticated;
grant all on public.client_contacts, public.document_templates, public.agreements, public.signature_requests,
  public.onboarding_item_templates, public.onboarding_checklists, public.onboarding_items to service_role;
grant usage on sequence public.agreement_number_seq to service_role;

revoke execute on function public.convert_to_client(uuid), public.approve_agreement(uuid, text),
  public.request_signature(uuid, text, text, text), public.record_signature(uuid, text, text, uuid),
  public.generate_onboarding_checklist(uuid) from public, anon;
grant execute on function public.convert_to_client(uuid), public.approve_agreement(uuid, text),
  public.request_signature(uuid, text, text, text), public.record_signature(uuid, text, text, uuid),
  public.generate_onboarding_checklist(uuid) to authenticated, service_role;
revoke execute on function app.guard_template(), app.guard_agreement(), app.guard_onboarding_item() from public, anon;
