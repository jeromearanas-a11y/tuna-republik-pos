-- Tuna Republik Files & Prompts (migration trfm_05_upload_checks, 2026-11-21).
-- tr_create_document / tr_add_document_version now:
--   * require the uploaded file to exist in the private bucket and to belong to the person calling (owner = auth.uid())
--   * record the size and type Supabase Storage measured, not what the browser said (storage use stays honest)
--   * tr_create_document also takes the company (default 'Tuna Republik Group')
-- No data changes. The old 11-argument tr_create_document had no callers yet (the page was not live).

create or replace function private.tr_object_info(p_path text)
returns table (size_bytes bigint, mime text) language sql stable security definer set search_path = '' as $$
  select coalesce((o.metadata ->> 'size')::bigint, 0), o.metadata ->> 'mimetype'
  from storage.objects o
  where o.bucket_id = 'tr-documents' and o.name = p_path and o.owner_id = (select auth.uid())::text
$$;
revoke all on function private.tr_object_info(text) from public, anon;
grant execute on function private.tr_object_info(text) to authenticated;

drop function if exists public.tr_create_document(uuid,text,text,uuid,text,uuid,text[],text,text,text,bigint);
create function public.tr_create_document(p_id uuid, p_title text, p_description text, p_department uuid, p_branch text,
  p_category uuid, p_tags text[], p_path text, p_file_name text, p_mime text, p_size bigint, p_company text default null) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare v_status text := case when private.tr_can_manage() then 'approved' else 'pending_approval' end;
        v_size bigint; v_mime text;
begin
  if p_path not like (p_id::text || '/%') then raise exception 'Invalid storage path'; end if;
  select i.size_bytes, i.mime into v_size, v_mime from private.tr_object_info(p_path) i;
  if v_size is null then raise exception 'The uploaded file was not found. Upload it again.' using errcode = '42501'; end if;
  insert into public.documents (id, title, description, company, department_id, branch, category_id, tags, status,
                                file_name, mime_type, size_bytes, storage_path, current_version)
  values (p_id, trim(p_title), nullif(trim(p_description), ''), coalesce(nullif(trim(p_company), ''), 'Tuna Republik Group'),
          p_department, nullif(trim(p_branch), ''), p_category, coalesce(p_tags, '{}'), v_status,
          p_file_name, coalesce(v_mime, p_mime), v_size, p_path, 1);
  insert into public.document_versions (document_id, version_no, storage_path, file_name, mime_type, size_bytes, note, uploaded_by_name)
  values (p_id, 1, p_path, p_file_name, coalesce(v_mime, p_mime), v_size, 'Initial upload', private.tr_name());
  return p_id;
end $$;

create or replace function public.tr_add_document_version(p_doc uuid, p_path text, p_file_name text, p_mime text, p_size bigint, p_note text) returns int
language plpgsql security invoker set search_path = '' as $$
declare v_next int; v_status text := case when private.tr_can_manage() then 'approved' else 'pending_approval' end;
        v_size bigint; v_mime text;
begin
  if p_path not like (p_doc::text || '/%') then raise exception 'Invalid storage path'; end if;
  select i.size_bytes, i.mime into v_size, v_mime from private.tr_object_info(p_path) i;
  if v_size is null then raise exception 'The uploaded file was not found. Upload it again.' using errcode = '42501'; end if;
  select current_version + 1 into v_next from public.documents where id = p_doc for update;
  if v_next is null then raise exception 'Document not found or not accessible' using errcode = '42501'; end if;
  insert into public.document_versions (document_id, version_no, storage_path, file_name, mime_type, size_bytes, note, uploaded_by_name)
  values (p_doc, v_next, p_path, p_file_name, coalesce(v_mime, p_mime), v_size, nullif(trim(p_note), ''), private.tr_name());
  update public.documents set current_version = v_next, storage_path = p_path, file_name = p_file_name,
         mime_type = coalesce(v_mime, p_mime), size_bytes = v_size, status = v_status where id = p_doc;
  return v_next;
end $$;

revoke all on function public.tr_create_document(uuid,text,text,uuid,text,uuid,text[],text,text,text,bigint,text),
  public.tr_add_document_version(uuid,text,text,text,bigint,text) from public, anon;
grant execute on function public.tr_create_document(uuid,text,text,uuid,text,uuid,text[],text,text,text,bigint,text),
  public.tr_add_document_version(uuid,text,text,text,bigint,text) to authenticated;
