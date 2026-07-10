-- Kapruka Concierge — app settings + daily message limits
-- Two tables: a single-row global config (admin-editable kill switch + daily
-- message limits) and a per-identity per-day usage counter. Both are SERVICE-
-- ROLE ONLY: RLS is enabled with NO public policies, so the anon/authenticated
-- keys can't read or write them — every access goes through the server routes
-- (/api/settings, /api/admin/settings, the /api/chat gate).

-- ─────────────────────────────────────────────────────────────────────────
-- app_settings — exactly one row (id = 1).
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.app_settings (
  id               integer primary key default 1 check (id = 1),
  anon_daily_limit integer not null default 5,
  user_daily_limit integer not null default 7,
  app_enabled      boolean not null default true,
  offline_message  text not null default 'We''ve paused the concierge for a moment — please check back soon.',
  updated_at       timestamptz not null default now()
);

insert into public.app_settings (id) values (1) on conflict (id) do nothing;

drop trigger if exists app_settings_set_updated_at on public.app_settings;
create trigger app_settings_set_updated_at
  before update on public.app_settings
  for each row execute function public.set_updated_at();

alter table public.app_settings enable row level security;
-- No policies on purpose: service role only.

-- ─────────────────────────────────────────────────────────────────────────
-- message_usage — one row per identity per day.
-- identity is "user:<uuid>" (signed in), "session:<uuid>" or "ip:<sha256>"
-- (anonymous — counted against BOTH keys so clearing localStorage doesn't
-- reset the allowance).
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.message_usage (
  identity text not null,
  day      date not null,
  count    integer not null default 0,
  primary key (identity, day)
);

alter table public.message_usage enable row level security;
-- No policies on purpose: service role only.

-- Atomic increment-and-read, so two parallel requests can't both sneak under
-- the limit. Runs with invoker rights — the anon key hits RLS and fails, only
-- the service role can call it usefully.
create or replace function public.increment_usage(p_identity text, p_day date)
returns integer
language sql
as $$
  insert into public.message_usage (identity, day, count)
  values (p_identity, p_day, 1)
  on conflict (identity, day)
  do update set count = public.message_usage.count + 1
  returning count;
$$;

revoke execute on function public.increment_usage(text, date) from anon, authenticated;
