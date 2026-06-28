-- Kapruka Concierge — chat persistence
-- Two tables back "restore my conversation after a refresh" (now) and a future
-- "previous chats" list. Same security model as the memory tables: RLS so a user
-- reads/writes ONLY their own rows (auth.uid() = user_id). Primary writes go
-- through the service-role server routes keyed by a VERIFIED user_id (see
-- /api/chats); RLS is the defense-in-depth backstop.
--
-- Anonymous shoppers are never persisted here — chat persistence requires login.

-- ─────────────────────────────────────────────────────────────────────────
-- chat_sessions — one row per conversation.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.chat_sessions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references auth.users (id) on delete cascade,
  title           text,
  archived        boolean not null default false,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  -- Drives the (future) "recent chats" ordering; bumped on every sync.
  last_message_at timestamptz not null default now()
);

create index if not exists chat_sessions_user_idx
  on public.chat_sessions (user_id, last_message_at desc);

drop trigger if exists chat_sessions_set_updated_at on public.chat_sessions;
create trigger chat_sessions_set_updated_at
  before update on public.chat_sessions
  for each row execute function public.set_updated_at();

alter table public.chat_sessions enable row level security;

drop policy if exists "own sessions - select" on public.chat_sessions;
create policy "own sessions - select" on public.chat_sessions
  for select using (auth.uid() = user_id);

drop policy if exists "own sessions - insert" on public.chat_sessions;
create policy "own sessions - insert" on public.chat_sessions
  for insert with check (auth.uid() = user_id);

drop policy if exists "own sessions - update" on public.chat_sessions;
create policy "own sessions - update" on public.chat_sessions
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own sessions - delete" on public.chat_sessions;
create policy "own sessions - delete" on public.chat_sessions
  for delete using (auth.uid() = user_id);

-- ─────────────────────────────────────────────────────────────────────────
-- chat_messages — one row per message. `id` is the client-generated ChatMessage
-- id, so a full-conversation sync UPSERTs (idempotent, no dedupe/seq bookkeeping).
-- `user_id` is denormalized so RLS is a plain column compare. `meta` holds the
-- renderable extras (toolResults, recalls, introLength, payLinkOrder, hidden) so
-- product carousels / tracking / pay-link cards re-render after a refresh.
-- ─────────────────────────────────────────────────────────────────────────
create table if not exists public.chat_messages (
  id         uuid primary key,
  session_id uuid not null references public.chat_sessions (id) on delete cascade,
  user_id    uuid not null references auth.users (id) on delete cascade,
  role       text not null check (role in ('user', 'assistant')),
  content    text not null default '',
  meta       jsonb not null default '{}'::jsonb,
  seq        integer not null default 0,
  created_at timestamptz not null default now()
);

create index if not exists chat_messages_session_idx
  on public.chat_messages (session_id, seq);

alter table public.chat_messages enable row level security;

drop policy if exists "own messages - select" on public.chat_messages;
create policy "own messages - select" on public.chat_messages
  for select using (auth.uid() = user_id);

drop policy if exists "own messages - insert" on public.chat_messages;
create policy "own messages - insert" on public.chat_messages
  for insert with check (auth.uid() = user_id);

drop policy if exists "own messages - update" on public.chat_messages;
create policy "own messages - update" on public.chat_messages
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);

drop policy if exists "own messages - delete" on public.chat_messages;
create policy "own messages - delete" on public.chat_messages
  for delete using (auth.uid() = user_id);
