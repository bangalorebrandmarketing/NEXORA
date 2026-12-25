-- Admin security functions and a small database-backed rate limiter.

-- Revoke every session of a user (forces sign-out on all devices at the next
-- token refresh). Requires users.manage. NOTE: on hosted Supabase verify in
-- staging that the function owner may delete from auth.sessions; if not,
-- the server falls back to banning the user through the Auth admin API.
create or replace function public.revoke_user_sessions(p_user_id uuid) returns int
language plpgsql security definer set search_path = '' as $$
declare n int;
begin
  if not app.has_permission('users.manage') then
    raise exception 'not authorised' using errcode = '42501';
  end if;
  delete from auth.sessions where user_id = p_user_id;
  get diagnostics n = row_count;
  perform app.log_audit('sessions_revoked', 'profiles', p_user_id::text, jsonb_build_object('sessions', n));
  return n;
end $$;

-- Security events the app reports (sign-in, sign-out, failed MFA, password reset).
create or replace function public.log_security_event(p_event text, p_detail jsonb default '{}'::jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if p_event not in ('sign_in', 'sign_out', 'password_reset_requested', 'password_changed', 'mfa_enrolled', 'mfa_failed', 'export') then
    raise exception 'unknown security event' using errcode = '22023';
  end if;
  perform app.log_audit('security_' || p_event, 'auth', auth.uid()::text, coalesce(p_detail, '{}'::jsonb) - 'password' - 'token');
end $$;

create table public.rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  hits int not null default 0,
  primary key (bucket, window_start)
);
alter table public.rate_limits enable row level security;
-- No policies: only the security-definer function below touches it.

-- Returns true when the call is allowed. Fixed-window counter.
create or replace function public.rate_limit_hit(p_bucket text, p_window_seconds int, p_max int) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  v_start timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  v_hits int;
begin
  if p_window_seconds < 1 or p_max < 1 or length(p_bucket) > 200 then
    raise exception 'invalid rate limit' using errcode = '22023';
  end if;
  insert into public.rate_limits (bucket, window_start, hits) values (p_bucket, v_start, 1)
  on conflict (bucket, window_start) do update set hits = public.rate_limits.hits + 1
  returning hits into v_hits;
  delete from public.rate_limits where window_start < now() - interval '1 day' and random() < 0.01;
  return v_hits <= p_max;
end $$;
revoke execute on function public.rate_limit_hit(text, int, int) from public, anon, authenticated;

-- Functions are executable by PUBLIC by default in Postgres. Anonymous
-- callers get nothing from these; restrict them to signed-in users.
revoke execute on function public.log_security_event(text, jsonb) from public, anon;
revoke execute on function public.revoke_user_sessions(uuid) from public, anon;
revoke execute on function public.submit_qualification_review(uuid, text, jsonb, text, jsonb) from public, anon;
revoke execute on function public.reopen_lead(uuid, text) from public, anon;
revoke execute on function public.merge_leads(uuid, uuid, text) from public, anon;
grant execute on function public.log_security_event(text, jsonb), public.revoke_user_sessions(uuid),
  public.submit_qualification_review(uuid, text, jsonb, text, jsonb), public.reopen_lead(uuid, text),
  public.merge_leads(uuid, uuid, text) to authenticated;
