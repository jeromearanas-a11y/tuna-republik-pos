-- Tuna Republik Files & Prompts (migration trfm_06_orphan_cleanup, 2026-11-21).
-- Supabase Storage needs SELECT as well as DELETE to remove an object. When an upload reaches the bucket but its record
-- cannot be saved (no permission for that department, connection drop), the page removes the file again. This lets the
-- person who uploaded it see ONLY their own files that no document version uses (checked without row-level security,
-- so a file attached to a document they cannot see stays hidden from them).
create or replace function private.tr_path_used(p_path text) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.document_versions v where v.storage_path = p_path) $$;
revoke all on function private.tr_path_used(text) from public, anon;
grant execute on function private.tr_path_used(text) to authenticated;

create policy "tr docs read own unattached" on storage.objects for select to authenticated
  using (bucket_id = 'tr-documents' and (select private.tr_can_edit()) and owner_id = (select auth.uid())::text
         and not private.tr_path_used(name));
