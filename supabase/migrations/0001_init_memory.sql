-- Kapruka Concierge — persistent memory schema
-- Three tables back cross-session recall. Every table has row-level security:
-- a user can read/write ONLY their own rows (auth.uid() = user_id). The
-- service-role key bypasses RLS for seeding/admin (server-side only).

-- ─────────────────────────────────────────────────────────────────────────
-- Helper: keep updated_at fresh on every UPDATE.
-- ─────────────────────────────────────────────────────────────────────────
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- customer_profile — the shopper's own preferences (one row per user).
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.customer_profile (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  -- { preferences, sizes, brands, dietary, default_city, default_address }
  profile    jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

drop trigger if exists customer_profile_set_updated_at on public.customer_profile;
create trigger customer_profile_set_updated_at
  before update on public.customer_profile
  for each row execute function public.set_updated_at();

alter table public.customer_profile enable row level security;

drop policy if exists "own profile - select" on public.customer_profile;
create policy "own profile - select" on public.customer_profile
  for select using (auth.uid() = user_id);

drop policy if exists "own profile - insert" on public.customer_profile;
create policy "own profile - insert" on public.customer_profile
  for insert with check (auth.uid() = user_id);

drop policy if exists "own profile - update" on public.customer_profile;
create policy "own profile - update" on public.customer_profile
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own profile - delete" on public.customer_profile;
create policy "own profile - delete" on public.customer_profile
  for delete using (auth.uid() = user_id);

-- ─────────────────────────────────────────────────────────────────────────
-- recipients — people the shopper gifts to (Amma, etc.).
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.recipients (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  name         text not null,
  relationship text,
  city         text,
  -- { preferences, dietary, allergies, notes }
  profile      jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now()
);

create index if not exists recipients_user_id_idx on public.recipients (user_id);

drop trigger if exists recipients_set_updated_at on public.recipients;
create trigger recipients_set_updated_at
  before update on public.recipients
  for each row execute function public.set_updated_at();

alter table public.recipients enable row level security;

drop policy if exists "own recipients - select" on public.recipients;
create policy "own recipients - select" on public.recipients
  for select using (auth.uid() = user_id);

drop policy if exists "own recipients - insert" on public.recipients;
create policy "own recipients - insert" on public.recipients
  for insert with check (auth.uid() = user_id);

drop policy if exists "own recipients - update" on public.recipients;
create policy "own recipients - update" on public.recipients
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own recipients - delete" on public.recipients;
create policy "own recipients - delete" on public.recipients
  for delete using (auth.uid() = user_id);

-- ─────────────────────────────────────────────────────────────────────────
-- order_history — past orders, for "order that again" recall.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.order_history (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null references auth.users (id) on delete cascade,
  order_ref      text,
  -- [{ id, name, qty, price }]
  items          jsonb not null default '[]'::jsonb,
  recipient_name text,
  city           text,
  ordered_at     timestamptz not null default now()
);

create index if not exists order_history_user_id_idx on public.order_history (user_id);

alter table public.order_history enable row level security;

drop policy if exists "own orders - select" on public.order_history;
create policy "own orders - select" on public.order_history
  for select using (auth.uid() = user_id);

drop policy if exists "own orders - insert" on public.order_history;
create policy "own orders - insert" on public.order_history
  for insert with check (auth.uid() = user_id);

drop policy if exists "own orders - update" on public.order_history;
create policy "own orders - update" on public.order_history
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own orders - delete" on public.order_history;
create policy "own orders - delete" on public.order_history
  for delete using (auth.uid() = user_id);
