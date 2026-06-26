-- Kapruka Concierge — promote customer_profile identity/PII fields to columns
-- The shopper's name, phone, default address and default city are first-class,
-- validated, queried fields — so they belong in real columns, not buried in the
-- `profile` jsonb. The flexible/sparse attributes (preferences, sizes, brands,
-- dietary) stay in `profile`. This is the "structured columns for what you
-- validate/query, jsonb for the soft bag of attributes" split.
--
-- `full_name` is genuinely new (it previously lived only in auth.users metadata),
-- so the agent/checkout can know the shopper's real name instead of guessing.
--
-- RLS is unchanged: the table-wide policies (auth.uid() = user_id) already cover
-- the new columns.

alter table public.customer_profile add column if not exists full_name       text;
alter table public.customer_profile add column if not exists default_phone    text;
alter table public.customer_profile add column if not exists default_address  text;
alter table public.customer_profile add column if not exists default_city     text;

-- Backfill the promoted fields from the existing profile jsonb (no data loss).
update public.customer_profile set
  default_phone   = coalesce(default_phone,   profile->>'default_phone'),
  default_address = coalesce(default_address, profile->>'default_address'),
  default_city    = coalesce(default_city,    profile->>'default_city')
where profile ? 'default_phone'
   or profile ? 'default_address'
   or profile ? 'default_city';

-- Backfill full_name from the auth user's metadata (where it lived until now).
update public.customer_profile cp set
  full_name = coalesce(
    cp.full_name,
    u.raw_user_meta_data->>'full_name',
    u.raw_user_meta_data->>'name'
  )
from auth.users u
where u.id = cp.user_id and cp.full_name is null;

-- Drop the now-promoted keys from the jsonb so there is one source of truth.
update public.customer_profile set
  profile = profile - 'default_phone' - 'default_address' - 'default_city';
