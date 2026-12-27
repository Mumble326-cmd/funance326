-- Funance's four tables, exactly as they are in the live database, without any data.
-- For rebuilding from nothing: run this in an EMPTY Supabase project, then the files in migrations/.
-- Do not run it on the live project, where these tables already exist.
--
-- Row Level Security (RLS) is what keeps people apart. The app's key is public, so the database
-- itself checks every row: auth.uid() is the person asking, user_id is the row's owner.

-- One row per person: the whole ledger.
create table public.ledgers (
  user_id    uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  data       jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- Entries waiting for review.
create table public.funance_inbox (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references auth.users (id) on delete cascade,
  ref        text not null,
  date       date not null,
  dir        text not null check (dir in ('out', 'in')),
  name       text not null check (length(name) between 1 and 40),
  amount     numeric(14,2) not null check (amount > 0),
  category   text,
  type       text,
  note       text,
  created_at timestamptz not null default now(),
  unique (user_id, ref)
);
create index funance_inbox_user_idx on public.funance_inbox (user_id);

-- Bank texts waiting for review. Only the "sms" function adds them.
create table public.funance_sms (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users (id) on delete cascade,
  text        text not null check (length(text) between 1 and 1000),
  received_at timestamptz not null default now()
);
create index funance_sms_user_idx on public.funance_sms (user_id, received_at);

-- The phone allowed to send bank texts, one per person. Only a fingerprint of its code is kept.
create table public.funance_devices (
  token_hash text primary key check (token_hash ~ '^[0-9a-f]{64}$'),
  user_id    uuid not null unique default auth.uid() references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

alter table public.ledgers         enable row level security;
alter table public.funance_inbox   enable row level security;
alter table public.funance_sms     enable row level security;
alter table public.funance_devices enable row level security;

create policy "read own ledger"   on public.ledgers for select to authenticated using ((select auth.uid()) = user_id);
create policy "create own ledger" on public.ledgers for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "update own ledger" on public.ledgers for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

create policy "read own inbox"  on public.funance_inbox for select to authenticated using ((select auth.uid()) = user_id);
create policy "clear own inbox" on public.funance_inbox for delete to authenticated using ((select auth.uid()) = user_id);

create policy "read own sms"  on public.funance_sms for select to authenticated using ((select auth.uid()) = user_id);
create policy "clear own sms" on public.funance_sms for delete to authenticated using ((select auth.uid()) = user_id);

create policy "read own device"   on public.funance_devices for select to authenticated using ((select auth.uid()) = user_id);
create policy "add own device"    on public.funance_devices for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "remove own device" on public.funance_devices for delete to authenticated using ((select auth.uid()) = user_id);

-- Supabase may give new tables to everyone. Take that back, then allow only what the app does.
-- anon (signed out) gets nothing. service_role is the server's own key and is not limited here.
revoke all on public.ledgers, public.funance_inbox, public.funance_sms, public.funance_devices from public, anon, authenticated;
grant select, insert, update on public.ledgers         to authenticated;
grant select, delete         on public.funance_inbox   to authenticated;
grant select, delete         on public.funance_sms     to authenticated;
grant select, insert, delete on public.funance_devices to authenticated;
