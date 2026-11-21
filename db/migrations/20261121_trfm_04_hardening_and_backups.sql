-- Tuna Republik Files & Prompts (migration trfm_04_hardening_and_backups, 2026-11-21). Additive only.
-- Builds on trfm_01_core_tables, trfm_02_policies_triggers_rpcs, trfm_03_seed_reference_data (applied earlier the
-- same day; their SQL is kept in supabase_migrations.schema_migrations — see docs/FILES-AND-PROMPTS.md).
--
-- 1. A document's file paths must sit in that document's own storage folder (<document id>/...). Stops an editor
--    from pointing a document or a version row at another document's file.
-- 2. Indexes for the foreign keys the screens filter on.
-- 3. Daily in-database backup of the module's tables (+ the list of stored files) in the private schema
--    trfm_backup, 03:10 Manila, kept 14 days (daily) / 60 days (any). Read-only towards production.

alter table public.documents
  add constraint documents_path_in_own_folder check (storage_path like id::text || '/%');
alter table public.document_versions
  add constraint document_versions_path_in_own_folder check (storage_path like document_id::text || '/%');

create index if not exists prompts_category_idx on public.prompts (category_id);
create index if not exists prompts_last_used_idx on public.prompts (last_used_at desc) where last_used_at is not null;
create index if not exists prompt_favorites_prompt_idx on public.prompt_favorites (prompt_id);
create index if not exists documents_category_idx on public.documents (category_id);
create index if not exists documents_updated_idx on public.documents (updated_at desc);

-- ===== backups =====
create extension if not exists pg_cron with schema pg_catalog;
create schema if not exists trfm_backup;
revoke all on schema trfm_backup from public, anon, authenticated;

create table if not exists trfm_backup.snapshots (
  id       bigint generated always as identity primary key,
  taken_at timestamptz not null default now(),
  reason   text not null default 'daily',
  counts   jsonb not null default '{}'::jsonb
);
create table if not exists trfm_backup.rows (
  snapshot_id bigint not null references trfm_backup.snapshots (id) on delete cascade,
  table_name  text not null,
  row_data    jsonb not null
);
create index if not exists trfm_backup_rows_idx on trfm_backup.rows (snapshot_id, table_name);
alter table trfm_backup.snapshots enable row level security;
alter table trfm_backup.rows enable row level security;
revoke all on all tables in schema trfm_backup from public, anon, authenticated;

create or replace function trfm_backup.take_snapshot(p_reason text default 'manual') returns bigint
language plpgsql security definer set search_path = '' as $$
declare sid bigint; t text; n int; c jsonb := '{}'::jsonb;
begin
  insert into trfm_backup.snapshots (reason) values (coalesce(p_reason, 'manual')) returning id into sid;
  foreach t in array array['departments','user_permissions','prompt_categories','document_categories','prompts',
                           'prompt_versions','prompt_favorites','documents','document_versions','audit_logs'] loop
    execute format('insert into trfm_backup.rows (snapshot_id, table_name, row_data) select $1, %L, to_jsonb(x) from public.%I x', t, t) using sid;
    get diagnostics n = row_count; c := c || jsonb_build_object(t, n);
  end loop;
  -- the list of stored files (names, sizes, types); the file bytes stay in Supabase Storage
  insert into trfm_backup.rows (snapshot_id, table_name, row_data)
  select sid, 'storage.objects', jsonb_build_object('name', o.name, 'size', o.metadata ->> 'size',
         'mimetype', o.metadata ->> 'mimetype', 'owner_id', o.owner_id, 'created_at', o.created_at)
  from storage.objects o where o.bucket_id = 'tr-documents';
  get diagnostics n = row_count; c := c || jsonb_build_object('storage.objects', n);
  update trfm_backup.snapshots set counts = c where id = sid;
  delete from trfm_backup.snapshots
  where id <> sid and ((reason = 'daily' and taken_at < now() - interval '14 days') or taken_at < now() - interval '60 days');
  return sid;
end $$;
revoke all on function trfm_backup.take_snapshot(text) from public, anon, authenticated;

select cron.schedule('trfm-backup-daily', '10 19 * * *', $job$select trfm_backup.take_snapshot('daily')$job$);
select trfm_backup.take_snapshot('manual: trfm_04 installed');
