-- Run this ONCE in Supabase: Dashboard > SQL Editor > New query > paste > Run.
create table if not exists public.kv (
  name text primary key,
  body text   not null,
  ts   bigint not null default 0
);

-- Lock the table: the public (anon) key can never read or write it.
-- Only the server's secret/service_role key (which bypasses RLS) can. Never put that key in the app or in GitHub.
alter table public.kv enable row level security;
