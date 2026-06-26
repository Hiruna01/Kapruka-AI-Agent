-- Kapruka Concierge — Magic Checkout
-- Cross-session prefill needs a saved recipient's delivery details, so we store
-- their phone + address alongside the existing name/relationship/city. These are
-- written ONLY at an explicit checkout (see /api/order), never from the Haiku
-- extraction (which still strips phone/address). The shopper's OWN default_phone
-- lives in customer_profile.profile (jsonb) — no DDL needed there.
--
-- RLS is unchanged: the table-wide policies (auth.uid() = user_id) already cover
-- these new columns, so a user reads/writes only their own recipients.

alter table public.recipients add column if not exists phone   text;
alter table public.recipients add column if not exists address text;
