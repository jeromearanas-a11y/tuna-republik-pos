-- Tuna Republik POS: automatic daily backups INSIDE the database (migration pos_backup_daily_snapshots, 2026-11-21).
--
-- What it does
--   * Every day at 03:00 Manila (19:00 UTC) pg_cron runs pos_backup.take_snapshot('daily'):
--     a full copy of public.pos4_docs (all POS data) and public.app_accounts (who may sign in) into the
--     private schema pos_backup, with a row count and an MD5 fingerprint recorded for later checking.
--   * Read-only towards production: it only SELECTs from public tables. The only rows it ever deletes are
--     OLD SNAPSHOTS in pos_backup (daily ones after 14 days, any snapshot after 60 days).
--   * pos_backup is not exposed through the website API (not in the API's exposed schemas) and anon /
--     authenticated get no rights on it; only the database owner (SQL editor, Claude's Supabase tools) can use it.
--
-- What it does NOT do: protect against losing the whole Supabase project. That is what the separate
-- off-site backup repository (GitHub Actions + pg_dump) is for. See docs/DATABASE-BACKUP-AND-RESTORE.md.

create extension if not exists pg_cron with schema pg_catalog;

create schema if not exists pos_backup;
revoke all on schema pos_backup from public, anon, authenticated;

create table if not exists pos_backup.snapshots (
  id            bigint generated always as identity primary key,
  taken_at      timestamptz not null default now(),
  reason        text not null default 'daily',
  pos4_rows     int  not null default 0,
  pos4_md5      text not null default '',
  accounts_rows int  not null default 0,
  accounts_md5  text not null default ''
);

create table if not exists pos_backup.pos4_docs (
  snapshot_id bigint not null references pos_backup.snapshots (id) on delete cascade,
  collection  text   not null,
  id          text   not null,
  data        jsonb  not null,
  updated_at  timestamptz not null,
  primary key (snapshot_id, collection, id)
);

create table if not exists pos_backup.app_accounts (
  snapshot_id bigint not null references pos_backup.snapshots (id) on delete cascade,
  email       text   not null,
  row_data    jsonb  not null,
  primary key (snapshot_id, email)
);

alter table pos_backup.snapshots    enable row level security;
alter table pos_backup.pos4_docs    enable row level security;
alter table pos_backup.app_accounts enable row level security;
revoke all on all tables in schema pos_backup from public, anon, authenticated;

-- Fingerprint of a set of POS rows: same rows + same data -> same MD5, whatever their updated_at.
-- The same formula is used by the off-site backup (scripts/fingerprint.sql in the backup repository).
create or replace function pos_backup.fp_pos4_live() returns text
language sql stable set search_path = '' as $$
  select coalesce(md5(string_agg(collection || '/' || id || '=' || data::text, E'\n' order by collection, id)), '')
  from public.pos4_docs;
$$;

create or replace function pos_backup.fp_pos4_snapshot(p_snapshot bigint) returns text
language sql stable set search_path = '' as $$
  select coalesce(md5(string_agg(collection || '/' || id || '=' || data::text, E'\n' order by collection, id)), '')
  from pos_backup.pos4_docs where snapshot_id = p_snapshot;
$$;

-- Take a snapshot now. Returns the snapshot id.
--   select pos_backup.take_snapshot('before patch190');
create or replace function pos_backup.take_snapshot(p_reason text default 'manual') returns bigint
language plpgsql set search_path = '' as $$
declare sid bigint;
begin
  insert into pos_backup.snapshots (reason) values (coalesce(nullif(btrim(p_reason), ''), 'manual')) returning id into sid;
  insert into pos_backup.pos4_docs (snapshot_id, collection, id, data, updated_at)
    select sid, d.collection, d.id, d.data, d.updated_at from public.pos4_docs d;
  insert into pos_backup.app_accounts (snapshot_id, email, row_data)
    select sid, a.email, to_jsonb(a) from public.app_accounts a;
  -- fingerprints are taken from the copy itself, so they describe exactly what this snapshot holds
  update pos_backup.snapshots s set
    pos4_rows     = (select count(*) from pos_backup.pos4_docs where snapshot_id = sid),
    pos4_md5      = pos_backup.fp_pos4_snapshot(sid),
    accounts_rows = (select count(*) from pos_backup.app_accounts where snapshot_id = sid),
    accounts_md5  = coalesce((select md5(string_agg(row_data::text, E'\n' order by email)) from pos_backup.app_accounts where snapshot_id = sid), '')
  where s.id = sid;
  -- retention: old SNAPSHOTS only, never production rows
  delete from pos_backup.snapshots
   where id <> sid and ((reason = 'daily' and taken_at < now() - interval '14 days') or taken_at < now() - interval '60 days');
  return sid;
end $$;

-- List snapshots (newest first) with per-collection counts.
create or replace view pos_backup.snapshot_list as
  select s.id, s.taken_at, (s.taken_at at time zone 'Asia/Manila') as taken_manila, s.reason, s.pos4_rows, s.accounts_rows, s.pos4_md5,
         (select jsonb_object_agg(collection, n) from (select collection, count(*) n from pos_backup.pos4_docs d where d.snapshot_id = s.id group by 1) c) as collections
  from pos_backup.snapshots s order by s.id desc;
revoke all on pos_backup.snapshot_list from public, anon, authenticated;

-- Check a snapshot: (1) its rows still match the fingerprint recorded when it was taken; (2) a test restore into a
-- scratch table (never the live table) gives back the same rows; (3) how it differs from live data right now.
create or replace function pos_backup.verify_snapshot(p_snapshot bigint)
returns table (check_name text, ok boolean, detail text)
language plpgsql set search_path = '' as $$
declare s pos_backup.snapshots; fp text; n int;
begin
  select * into s from pos_backup.snapshots where id = p_snapshot;
  if s.id is null then raise exception 'No snapshot %', p_snapshot; end if;
  fp := pos_backup.fp_pos4_snapshot(p_snapshot);
  select count(*) into n from pos_backup.pos4_docs where snapshot_id = p_snapshot;
  check_name := 'snapshot intact'; ok := fp = s.pos4_md5 and n = s.pos4_rows;
  detail := n || ' rows, md5 ' || fp || ' (recorded ' || s.pos4_md5 || ')'; return next;

  create temp table if not exists pg_temp.pos_backup_restore_test (collection text, id text, data jsonb, updated_at timestamptz, primary key (collection, id)) on commit drop;
  truncate pg_temp.pos_backup_restore_test;
  insert into pg_temp.pos_backup_restore_test select collection, id, data, now() from pos_backup.pos4_docs where snapshot_id = p_snapshot;
  select count(*), coalesce(md5(string_agg(collection || '/' || id || '=' || data::text, E'\n' order by collection, id)), '')
    into n, fp from pg_temp.pos_backup_restore_test;
  check_name := 'test restore (scratch table)'; ok := fp = s.pos4_md5 and n = s.pos4_rows;
  detail := n || ' rows restored, md5 ' || fp; return next;

  check_name := 'difference from live data now (information)'; ok := true;
  select 'live ' || (select count(*) from public.pos4_docs) || ' rows; changed since snapshot ' ||
         (select count(*) from public.pos4_docs l join pos_backup.pos4_docs b on b.snapshot_id = p_snapshot and b.collection = l.collection and b.id = l.id where b.data <> l.data) ||
         ', added since ' || (select count(*) from public.pos4_docs l where not exists (select 1 from pos_backup.pos4_docs b where b.snapshot_id = p_snapshot and b.collection = l.collection and b.id = l.id)) ||
         ', missing now ' || (select count(*) from pos_backup.pos4_docs b where b.snapshot_id = p_snapshot and not exists (select 1 from public.pos4_docs l where l.collection = b.collection and l.id = b.id))
    into detail;
  return next;
end $$;

-- Put records back from a snapshot. Default is a DRY RUN that changes nothing and only reports what would happen.
--   select * from pos_backup.restore_pos4(12);                              -- dry run, all collections
--   select * from pos_backup.restore_pos4(12, array['menu','olmenu'], false); -- really restore two collections
-- A real run first takes a 'before restore' snapshot (the recovery point), then inserts records that are missing
-- and puts back records whose data differs. It never deletes live records (records created after the snapshot stay).
create or replace function pos_backup.restore_pos4(p_snapshot bigint, p_collections text[] default null, p_dry_run boolean default true)
returns table (collection text, to_add int, to_put_back int, same int, only_in_live int, recovery_point bigint)
language plpgsql set search_path = '' as $$
declare rp bigint;
begin
  if not exists (select 1 from pos_backup.snapshots where id = p_snapshot) then raise exception 'No snapshot %', p_snapshot; end if;
  if not p_dry_run then
    rp := pos_backup.take_snapshot('before restore of snapshot ' || p_snapshot);
  end if;
  return query
    with b as (select * from pos_backup.pos4_docs where snapshot_id = p_snapshot and (p_collections is null or pos_backup.pos4_docs.collection = any (p_collections))),
         l as (select * from public.pos4_docs where p_collections is null or public.pos4_docs.collection = any (p_collections)),
         cols as (select b.collection from b union select l.collection from l)
    select c.collection,
           (select count(*)::int from b where b.collection = c.collection and not exists (select 1 from l where l.collection = b.collection and l.id = b.id)),
           (select count(*)::int from b join l on l.collection = b.collection and l.id = b.id where b.collection = c.collection and l.data <> b.data),
           (select count(*)::int from b join l on l.collection = b.collection and l.id = b.id where b.collection = c.collection and l.data = b.data),
           (select count(*)::int from l where l.collection = c.collection and not exists (select 1 from b where b.collection = l.collection and b.id = l.id)),
           rp
    from cols c order by 1;
  if not p_dry_run then
    insert into public.pos4_docs as t (collection, id, data, updated_at)
      select b.collection, b.id, b.data, now() from pos_backup.pos4_docs b
       where b.snapshot_id = p_snapshot and (p_collections is null or b.collection = any (p_collections))
    on conflict on constraint pos4_docs_pkey do update set data = excluded.data where t.data is distinct from excluded.data;
  end if;
end $$;

revoke all on all functions in schema pos_backup from public, anon, authenticated;

-- the daily job (03:00 Manila). Re-running this migration keeps a single job of this name.
select cron.unschedule(jobid) from cron.job where jobname = 'pos-backup-daily';
select cron.schedule('pos-backup-daily', '0 19 * * *', $job$select pos_backup.take_snapshot('daily')$job$);
