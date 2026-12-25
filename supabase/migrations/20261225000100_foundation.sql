-- NEXORA foundation: identity, roles, permissions, clients anchor, audit.
-- Security model: RLS on every exposed table, deny by default. Policies call
-- helper functions in the private `app` schema (not exposed through the API).

create schema if not exists app;
revoke all on schema app from public;
grant usage on schema app to authenticated, service_role;

-- ---------------------------------------------------------------- enums
create type public.app_role as enum (
  'super_admin', 'admin', 'business_development', 'project_manager',
  'employee', 'finance', 'client'
);
create type public.account_status as enum ('invited', 'active', 'suspended', 'deactivated');
create type public.user_type as enum ('staff', 'client');

-- ---------------------------------------------------------------- generic helpers
create or replace function app.set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at := now();
  return new;
end $$;

create or replace function app.request_id() returns text
language sql stable as $$
  select coalesce(
    nullif(current_setting('nexora.request_id', true), ''),
    (nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-request-id')
  )
$$;

-- ---------------------------------------------------------------- clients (anchor for client-portal access)
-- Full client profile columns are added in the clients/sales migration; the
-- table is created here because profiles and RLS helpers reference it.
create table public.clients (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(trim(display_name)) between 1 and 200),
  status text not null default 'onboarding'
    check (status in ('prospect', 'onboarding', 'active', 'inactive', 'archived')),
  account_manager_id uuid,
  created_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create trigger clients_updated_at before update on public.clients
  for each row execute function app.set_updated_at();

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  full_name text not null default '' check (length(full_name) <= 200),
  phone text check (phone is null or phone ~ '^\+[1-9][0-9]{6,14}$'),
  user_type public.user_type not null default 'staff',
  client_id uuid references public.clients(id) on delete restrict,
  status public.account_status not null default 'active',
  mfa_required boolean not null default false,
  last_seen_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint client_users_have_client check (user_type = 'staff' or client_id is not null),
  constraint staff_have_no_client check (user_type = 'client' or client_id is null)
);
create unique index profiles_email_key on public.profiles (lower(email));
create trigger profiles_updated_at before update on public.profiles
  for each row execute function app.set_updated_at();

alter table public.clients
  add constraint clients_account_manager_fk foreign key (account_manager_id) references public.profiles(id) on delete set null,
  add constraint clients_created_by_fk foreign key (created_by) references public.profiles(id) on delete set null;

create table public.user_roles (
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.app_role not null,
  granted_by uuid references public.profiles(id) on delete set null,
  granted_at timestamptz not null default now(),
  primary key (user_id, role)
);

create table public.role_permissions (
  role public.app_role not null,
  permission text not null check (permission ~ '^[a-z_]+\.[a-z_]+$'),
  primary key (role, permission)
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  email text not null check (email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  role public.app_role not null,
  client_id uuid references public.clients(id) on delete cascade,
  invited_by uuid references public.profiles(id) on delete set null,
  expires_at timestamptz not null default now() + interval '7 days',
  accepted_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now(),
  constraint client_invite_has_client check ((role = 'client') = (client_id is not null))
);
create unique index invitations_open_email on public.invitations (lower(email))
  where accepted_at is null and revoked_at is null;

-- ---------------------------------------------------------------- audit log (append-only)
create table public.audit_logs (
  id bigint generated always as identity primary key,
  occurred_at timestamptz not null default now(),
  actor_id uuid,
  action text not null,
  entity_type text not null,
  entity_id text,
  request_id text,
  summary jsonb not null default '{}'::jsonb
);
create index audit_logs_entity on public.audit_logs (entity_type, entity_id, occurred_at desc);
create index audit_logs_actor on public.audit_logs (actor_id, occurred_at desc);

create or replace function app.log_audit(p_action text, p_entity_type text, p_entity_id text, p_summary jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, request_id, summary)
  values (auth.uid(), p_action, p_entity_type, p_entity_id, app.request_id(), coalesce(p_summary, '{}'::jsonb));
end $$;

-- Row-change audit trigger. TG_ARGV[0..] = columns whose old/new values are
-- safe to record (never secrets). Other changed columns are named only.
create or replace function app.audit_row() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old jsonb := case when tg_op in ('UPDATE', 'DELETE') then to_jsonb(old) end;
  v_new jsonb := case when tg_op in ('INSERT', 'UPDATE') then to_jsonb(new) end;
  v_changed text[] := '{}';
  v_values jsonb := '{}'::jsonb;
  k text;
  i int;
begin
  if tg_op = 'UPDATE' then
    for k in select jsonb_object_keys(v_new) loop
      if k not in ('updated_at') and (v_old -> k) is distinct from (v_new -> k) then
        v_changed := v_changed || k;
      end if;
    end loop;
    if array_length(v_changed, 1) is null then
      return new;
    end if;
  end if;
  for i in 0 .. coalesce(tg_nargs, 0) - 1 loop
    k := tg_argv[i];
    if tg_op = 'UPDATE' and k = any (v_changed) then
      v_values := v_values || jsonb_build_object(k, jsonb_build_object('from', v_old -> k, 'to', v_new -> k));
    elsif tg_op = 'INSERT' and v_new ? k then
      v_values := v_values || jsonb_build_object(k, v_new -> k);
    elsif tg_op = 'DELETE' and v_old ? k then
      v_values := v_values || jsonb_build_object(k, v_old -> k);
    end if;
  end loop;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, request_id, summary)
  values (
    auth.uid(),
    lower(tg_op),
    tg_table_name,
    coalesce(v_new ->> 'id', v_old ->> 'id'),
    app.request_id(),
    jsonb_strip_nulls(jsonb_build_object(
      'changed', case when tg_op = 'UPDATE' then to_jsonb(v_changed) end,
      'values', nullif(v_values, '{}'::jsonb)
    ))
  );
  return coalesce(new, old);
end $$;

-- ---------------------------------------------------------------- access helpers
create or replace function app.is_active_user() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles p where p.id = auth.uid() and p.status = 'active')
$$;

create or replace function app.has_role(p_role public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.user_roles r
    join public.profiles p on p.id = r.user_id
    where r.user_id = auth.uid() and r.role = p_role and p.status = 'active'
  )
$$;

create or replace function app.has_permission(p_permission text) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1
    from public.user_roles r
    join public.profiles p on p.id = r.user_id and p.status = 'active'
    join public.role_permissions rp on rp.role = r.role
    where r.user_id = auth.uid() and rp.permission = p_permission
  )
$$;

create or replace function app.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid() and p.status = 'active' and p.user_type = 'staff'
  )
$$;

create or replace function app.current_client_id() returns uuid
language sql stable security definer set search_path = '' as $$
  select p.client_id from public.profiles p
  where p.id = auth.uid() and p.status = 'active' and p.user_type = 'client'
$$;

grant execute on all functions in schema app to authenticated, service_role;

-- Public wrapper so the app can ask "what can I do" without reading the matrix.
create or replace function public.my_permissions() returns setof text
language sql stable security definer set search_path = '' as $$
  select distinct rp.permission
  from public.user_roles r
  join public.profiles p on p.id = r.user_id and p.status = 'active'
  join public.role_permissions rp on rp.role = r.role
  where r.user_id = auth.uid()
$$;

-- ---------------------------------------------------------------- guard rails
-- A user can edit their own name/phone, never their status, type or client.
create or replace function app.guard_profile_update() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then
    return new; -- service role / migrations
  end if;
  if not app.has_permission('users.manage') then
    if new.id <> auth.uid()
       or new.status is distinct from old.status
       or new.user_type is distinct from old.user_type
       or new.client_id is distinct from old.client_id
       or new.email is distinct from old.email
       or new.mfa_required is distinct from old.mfa_required then
      raise exception 'not allowed to change these profile fields' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
create trigger profiles_guard before update on public.profiles
  for each row execute function app.guard_profile_update();

-- Only super admins may grant or remove super_admin; nobody removes their own
-- last super_admin role (prevents lock-out).
create or replace function app.guard_user_roles() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_role public.app_role := coalesce(new.role, old.role);
begin
  if auth.uid() is null then
    return coalesce(new, old);
  end if;
  if v_role = 'super_admin' and not app.has_role('super_admin') then
    raise exception 'only a super admin can change super admin roles' using errcode = '42501';
  end if;
  if tg_op = 'DELETE' and old.role = 'super_admin'
     and (select count(*) from public.user_roles where role = 'super_admin') <= 1 then
    raise exception 'cannot remove the last super admin' using errcode = '42501';
  end if;
  return coalesce(new, old);
end $$;
create trigger user_roles_guard before insert or update or delete on public.user_roles
  for each row execute function app.guard_user_roles();

create trigger user_roles_audit after insert or update or delete on public.user_roles
  for each row execute function app.audit_row('user_id', 'role', 'granted_by');
create trigger role_permissions_audit after insert or update or delete on public.role_permissions
  for each row execute function app.audit_row('role', 'permission');
create trigger profiles_audit after update on public.profiles
  for each row execute function app.audit_row('status', 'user_type', 'client_id', 'mfa_required');
create trigger invitations_audit after insert or update on public.invitations
  for each row execute function app.audit_row('email', 'role', 'client_id', 'accepted_at', 'revoked_at');
create trigger clients_audit after insert or update or delete on public.clients
  for each row execute function app.audit_row('display_name', 'status', 'account_manager_id', 'archived_at');

-- ---------------------------------------------------------------- new auth user -> profile
-- Profiles are created from an accepted invitation only. A sign-up without an
-- open invitation gets a deactivated profile and no roles (no self-registration
-- into the internal workspace).
create or replace function app.handle_new_auth_user() returns trigger
language plpgsql security definer set search_path = '' as $$
declare inv public.invitations;
begin
  select * into inv from public.invitations i
  where lower(i.email) = lower(new.email) and i.accepted_at is null and i.revoked_at is null and i.expires_at > now()
  order by i.created_at desc limit 1;

  if inv.id is null then
    insert into public.profiles (id, email, full_name, status)
    values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''), 'deactivated');
    perform app.log_audit('signup_without_invitation', 'profiles', new.id::text, jsonb_build_object('email_domain', split_part(new.email, '@', 2)));
    return new;
  end if;

  insert into public.profiles (id, email, full_name, user_type, client_id, status)
  values (
    new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    case when inv.role = 'client' then 'client'::public.user_type else 'staff'::public.user_type end,
    inv.client_id, 'active'
  );
  insert into public.user_roles (user_id, role, granted_by) values (new.id, inv.role, inv.invited_by);
  update public.invitations set accepted_at = now() where id = inv.id;
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function app.handle_new_auth_user();

-- ---------------------------------------------------------------- RLS
alter table public.clients enable row level security;
alter table public.profiles enable row level security;
alter table public.user_roles enable row level security;
alter table public.role_permissions enable row level security;
alter table public.invitations enable row level security;
alter table public.audit_logs enable row level security;

create policy profiles_select on public.profiles for select to authenticated
  using (id = auth.uid() or (app.is_staff() and app.has_permission('users.read')));
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid() or app.has_permission('users.manage'))
  with check (id = auth.uid() or app.has_permission('users.manage'));

create policy user_roles_select on public.user_roles for select to authenticated
  using (user_id = auth.uid() or app.has_permission('users.read'));
create policy user_roles_write on public.user_roles for all to authenticated
  using (app.has_permission('roles.manage')) with check (app.has_permission('roles.manage'));

create policy role_permissions_select on public.role_permissions for select to authenticated
  using (app.is_staff());
create policy role_permissions_write on public.role_permissions for all to authenticated
  using (app.has_role('super_admin')) with check (app.has_role('super_admin'));

create policy invitations_rw on public.invitations for all to authenticated
  using (app.has_permission('users.manage')) with check (app.has_permission('users.manage'));

create policy audit_select on public.audit_logs for select to authenticated
  using (app.has_permission('audit.read'));
-- No insert/update/delete policies: audit rows are written only by
-- security-definer functions and cannot be edited through the API.
revoke update, delete, truncate on public.audit_logs from authenticated, anon;

-- Replaced in later migrations to add engagement-team access.
create or replace function app.can_read_client(p_client_id uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select
    (app.is_staff() and (
      app.has_permission('clients.read_all')
      or (app.has_permission('clients.read_assigned') and exists (
        select 1 from public.clients c where c.id = p_client_id and c.account_manager_id = auth.uid()))
    ))
    or p_client_id = app.current_client_id()
$$;
grant execute on function app.can_read_client(uuid) to authenticated, service_role;

create policy clients_select on public.clients for select to authenticated
  using (
    (app.is_staff() and (app.has_permission('clients.read_all')
      or (app.has_permission('clients.read_assigned') and account_manager_id = auth.uid())))
    or id = app.current_client_id()
    or app.can_read_client(id)
  );
create policy clients_insert on public.clients for insert to authenticated
  with check (app.has_permission('clients.write'));
create policy clients_update on public.clients for update to authenticated
  using (app.has_permission('clients.write')) with check (app.has_permission('clients.write'));
-- No delete policy: clients are archived, not deleted.
