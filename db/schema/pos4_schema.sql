-- Tuna Republik POS (website) — database structure, as read from the live Supabase project on 2026-11-21.
-- Project: "Tuna Republik" (ref bkecnvjjwotbpretrcxm, ap-southeast-1, PostgreSQL 17). The same project also holds the
-- Online Order v2 (pos2_*), pos3, HRIS (hris_*), map (map_docs) and prompt-library tables; they are NOT part of this file.
--
-- Rebuild order on an empty Supabase project:
--   1. this file            (tables, security rules, sign-in helpers, update-time trigger, realtime)
--   2. db/pos4_pub.sql       (customer QR ordering functions pos4_pub_*, pos4__pay, pos4__branch_ok)
--   3. db/migrations/20261121_pos_backup_daily_snapshots.sql   (automatic daily snapshots)
--   4. data: see docs/DATABASE-BACKUP-AND-RESTORE.md

-- ---------- tables ----------
create table if not exists public.app_accounts (      -- e-mail addresses allowed to use the shared POS data
  email      text primary key,
  name       text,
  is_admin   boolean not null default false,
  note       text,
  created_at timestamptz not null default now()
);

create table if not exists public.pos4_docs (         -- ALL POS data: one row per record, grouped by collection
  collection text not null,                           -- orders, menu, olmenu, users, config, loans, clients, tunain, ...
  id         text not null,
  data       jsonb not null,
  updated_at timestamptz not null default now(),      -- set on every update (trigger); devices catch up by it
  primary key (collection, id)
);
create index if not exists pos4_docs_updated_at_idx on public.pos4_docs using btree (updated_at);

-- ---------- security (row level security) ----------
alter table public.app_accounts enable row level security;
alter table public.pos4_docs    enable row level security;

create or replace function public.is_pos_account()
 returns boolean language sql stable security definer set search_path to '' as $function$
  select exists (select 1 from public.app_accounts a where lower(a.email) = lower(coalesce(auth.jwt() ->> 'email', '')));
$function$;

create policy "pos accounts read own row" on public.app_accounts for select using (lower(email) = lower((auth.jwt() ->> 'email'::text)));
create policy "pos4 read"   on public.pos4_docs for select using ((select public.is_pos_account()));
create policy "pos4 insert" on public.pos4_docs for insert with check ((select public.is_pos_account()));
create policy "pos4 update" on public.pos4_docs for update using ((select public.is_pos_account())) with check ((select public.is_pos_account()));
create policy "pos4 delete" on public.pos4_docs for delete using ((select public.is_pos_account()));

revoke all on public.pos4_docs from anon;             -- customers never read the table directly (only pos4_pub_* functions)
grant select, insert, update, delete on public.pos4_docs to authenticated;

-- signed-in staff: who am I (used by app/cloud4.js after sign-in)
create or replace function public.pos2_me()
 returns table(id uuid, name text, email text, is_admin boolean) language sql stable security definer set search_path to '' as $function$
  select u.id, coalesce(nullif(a.name, ''), split_part(u.email, '@', 1)), u.email::text, a.is_admin
  from auth.users u join public.app_accounts a on lower(a.email) = lower(u.email)
  where u.id = auth.uid();
$function$;
revoke execute on function public.pos2_me() from public, anon;
grant execute on function public.pos2_me() to authenticated;
revoke execute on function public.is_pos_account() from public, anon;
grant execute on function public.is_pos_account() to authenticated;

-- ---------- updated_at on every change ----------
create or replace function public.pos4_touch()
 returns trigger language plpgsql set search_path to '' as $function$
begin
  new.updated_at := now();
  return new;
end $function$;
-- (live has two identical triggers, pos4_docs_touch and pos4_touch; one is enough on a rebuild)
create trigger pos4_touch before update on public.pos4_docs for each row execute function public.pos4_touch();

-- ---------- live sync between devices ----------
alter publication supabase_realtime add table public.pos4_docs;

-- ---------- Authentication (set in the Supabase dashboard, not SQL) ----------
-- Staff sign in with Supabase Auth e-mail + password. Each staff e-mail must ALSO be a row in public.app_accounts.
-- Authentication › URL Configuration › Site URL / Redirect URLs must include https://tuna-republik-pos-app.vercel.app
-- (password-reset links).
