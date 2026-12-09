-- patch363: POS passwords move to a locked server table. Only the owner, with the Owner key, can see or change them.
-- Tables have RLS on and no policies, and anon/authenticated have no table rights: they are reachable only through the
-- security-definer functions below. Every till signs into Supabase with the same POS staff account, so the server can't
-- tell the owner apart from a till by login. Viewing or changing a password therefore needs the Owner key: a passphrase
-- whose bcrypt hash lives only here. 5 wrong keys lock it for 15 minutes.
-- pos4_pw.bhash = bcrypt, used for sign-in. pos4_pw.enc = pgp_sym_encrypt(password, Vault secret 'pos4_pw_key'), which only
-- pos4_staff_pwview decrypts. pos4_pw.legacy = the old PBKDF2 record {salt, iter, hash} copied from the shared users doc;
-- it is replaced by bhash + enc at that person's first good sign-in.

create table if not exists public.pos4_pw (
  user_id text primary key,
  bhash text,
  enc bytea,
  legacy jsonb,
  fails int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
create table if not exists public.pos4_owner (
  id int primary key default 1 check (id = 1),
  owner_user text not null,
  khash text not null,
  fails int not null default 0,
  locked_until timestamptz,
  set_at timestamptz not null default now()
);
alter table public.pos4_pw enable row level security;
alter table public.pos4_owner enable row level security;
revoke all on public.pos4_pw, public.pos4_owner from public, anon, authenticated;

do $$ begin
  if not exists (select 1 from vault.secrets where name = 'pos4_pw_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'base64'), 'pos4_pw_key', 'POS password vault key (pos4_pw.enc)');
  end if;
end $$;

-- ---------- internal helpers (no client may call them) ----------
create or replace function public.pos4_pw_staff() returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from auth.users u join public.app_accounts a on lower(a.email) = lower(u.email) where u.id = auth.uid());
$$;

create or replace function public.pos4_pw_key() returns text language sql stable security definer set search_path = '' as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'pos4_pw_key' limit 1;
$$;

-- PBKDF2-HMAC-SHA256, one 32-byte block (what the page used: WebCrypto deriveBits 256). Checked against RFC 7914's vector.
create or replace function public.pos4_pw_pbkdf2(pw text, salt bytea, iter int) returns text language plpgsql immutable set search_path = '' as $$
declare u bytea; t bytea; k bytea := convert_to(pw, 'UTF8'); i int; j int; a bigint; b bigint; outp text;
begin
  u := extensions.hmac(salt || '\x00000001'::bytea, k, 'sha256'); t := u;
  for i in 2..iter loop
    u := extensions.hmac(u, k, 'sha256');
    outp := '';
    for j in 0..3 loop
      a := ('x' || encode(substring(t from j * 8 + 1 for 8), 'hex'))::bit(64)::bigint;
      b := ('x' || encode(substring(u from j * 8 + 1 for 8), 'hex'))::bit(64)::bigint;
      outp := outp || lpad(to_hex(a # b), 16, '0');
    end loop;
    t := decode(outp, 'hex');
  end loop;
  return encode(t, 'hex');
end $$;

-- 'ok' | 'bad' | 'locked' | 'none' (no key set yet)
create or replace function public.pos4_pw_ownerok(p_key text) returns text language plpgsql security definer set search_path = '' as $$
declare o public.pos4_owner%rowtype;
begin
  select * into o from public.pos4_owner where id = 1 for update;
  if not found then return 'none'; end if;
  if o.locked_until is not null and o.locked_until > now() then return 'locked'; end if;
  if extensions.crypt(coalesce(p_key, ''), o.khash) = o.khash then
    update public.pos4_owner set fails = 0, locked_until = null where id = 1; return 'ok';
  end if;
  update public.pos4_owner set fails = case when o.fails + 1 >= 5 then 0 else o.fails + 1 end,
    locked_until = case when o.fails + 1 >= 5 then now() + interval '15 minutes' else null end where id = 1;
  return 'bad';
end $$;

create or replace function public.pos4_pw_store(p_user text, p_pw text) returns void language sql security definer set search_path = '' as $$
  insert into public.pos4_pw (user_id, bhash, enc, legacy, fails, locked_until, updated_at)
  values (p_user, extensions.crypt(p_pw, extensions.gen_salt('bf', 10)), extensions.pgp_sym_encrypt(p_pw, public.pos4_pw_key()), null, 0, null, now())
  on conflict (user_id) do update set bhash = excluded.bhash, enc = excluded.enc, legacy = null, fails = 0, locked_until = null, updated_at = now();
$$;

-- ---------- functions the signed-in POS device calls (TRCloud.staff) ----------
-- Sign-in check: 'ok' | 'bad' | 'locked' | 'none'. 5 wrong for one user = 30 s lock for that user.
create or replace function public.pos4_staff_pwcheck(p_user text, p_pw text) returns text language plpgsql security definer set search_path = '' as $$
declare r public.pos4_pw%rowtype; ok boolean := false;
begin
  if not public.pos4_pw_staff() then raise exception 'not allowed'; end if;
  select * into r from public.pos4_pw where user_id = p_user for update;
  if not found or (r.bhash is null and r.legacy is null) then return 'none'; end if;
  if r.locked_until is not null and r.locked_until > now() then return 'locked'; end if;
  if r.bhash is not null then
    ok := extensions.crypt(coalesce(p_pw, ''), r.bhash) = r.bhash;
  elsif (r.legacy ->> 'hash') is not null then
    ok := public.pos4_pw_pbkdf2(coalesce(p_pw, ''), decode(r.legacy ->> 'salt', 'hex'), coalesce((r.legacy ->> 'iter')::int, 120000)) = (r.legacy ->> 'hash');
    if ok then perform public.pos4_pw_store(p_user, p_pw); end if;   -- first good sign-in: now viewable by the owner
  end if;
  if ok then update public.pos4_pw set fails = 0, locked_until = null where user_id = p_user; return 'ok'; end if;
  update public.pos4_pw set fails = case when r.fails + 1 >= 5 then 0 else r.fails + 1 end,
    locked_until = case when r.fails + 1 >= 5 then now() + interval '30 seconds' else null end where user_id = p_user;
  return 'bad';
end $$;

-- Owner key state: {set, owner, locked}
create or replace function public.pos4_staff_ownerstat() returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare o public.pos4_owner%rowtype;
begin
  if not public.pos4_pw_staff() then raise exception 'not allowed'; end if;
  select * into o from public.pos4_owner where id = 1;
  if not found then return jsonb_build_object('set', false); end if;
  return jsonb_build_object('set', true, 'owner', o.owner_user, 'locked', coalesce(o.locked_until > now(), false));
end $$;

-- First time: p_owner must be an active Administrator in the shared users data, p_old is ignored.
-- Later: p_old must be the current key (the owner stays the same). Returns 'ok' | 'bad' | 'locked' | 'short' | 'notadmin'.
create or replace function public.pos4_staff_ownerset(p_owner text, p_new text, p_old text) returns text language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  if not public.pos4_pw_staff() then raise exception 'not allowed'; end if;
  if length(coalesce(p_new, '')) < 8 then return 'short'; end if;
  if not exists (select 1 from public.pos4_owner where id = 1) then
    if not exists (select 1 from public.pos4_docs d where d.collection = 'users' and d.id = p_owner and d.data ->> 'role' = 'ADMIN'
                   and coalesce((d.data ->> 'active')::boolean, true) and not coalesce((d.data ->> 'removed')::boolean, false)) then return 'notadmin'; end if;
    insert into public.pos4_owner (id, owner_user, khash) values (1, p_owner, extensions.crypt(p_new, extensions.gen_salt('bf', 10)))
      on conflict (id) do nothing;
    return 'ok';
  end if;
  st := public.pos4_pw_ownerok(p_old);
  if st <> 'ok' then return st; end if;
  update public.pos4_owner set khash = extensions.crypt(p_new, extensions.gen_salt('bf', 10)), set_at = now() where id = 1;
  return 'ok';
end $$;

-- Show every password: {ok, pw: {user_id: password}, pending: [user_id]} or {ok: false, why}
create or replace function public.pos4_staff_pwview(p_key text) returns jsonb language plpgsql security definer set search_path = '' as $$
declare st text; k text;
begin
  if not public.pos4_pw_staff() then raise exception 'not allowed'; end if;
  st := public.pos4_pw_ownerok(p_key);
  if st <> 'ok' then return jsonb_build_object('ok', false, 'why', st); end if;
  k := public.pos4_pw_key();
  return jsonb_build_object('ok', true,
    'pw', coalesce((select jsonb_object_agg(user_id, extensions.pgp_sym_decrypt(enc, k)) from public.pos4_pw where enc is not null), '{}'::jsonb),
    'pending', coalesce((select jsonb_agg(user_id) from public.pos4_pw where enc is null and legacy is not null), '[]'::jsonb));
end $$;

-- Set (or with an empty p_pw remove) one person's password. 'ok' | 'bad' | 'locked' | 'none' | 'short'
create or replace function public.pos4_staff_pwset(p_key text, p_user text, p_pw text) returns text language plpgsql security definer set search_path = '' as $$
declare st text;
begin
  if not public.pos4_pw_staff() then raise exception 'not allowed'; end if;
  if coalesce(p_user, '') !~ '^[A-Za-z0-9_-]{1,40}$' then raise exception 'bad user id'; end if;
  st := public.pos4_pw_ownerok(p_key);
  if st <> 'ok' then return st; end if;
  if coalesce(p_pw, '') = '' then delete from public.pos4_pw where user_id = p_user; return 'ok'; end if;
  if length(p_pw) < 6 then return 'short'; end if;
  perform public.pos4_pw_store(p_user, p_pw);
  return 'ok';
end $$;

revoke all on function public.pos4_pw_staff(), public.pos4_pw_key(), public.pos4_pw_pbkdf2(text, bytea, int), public.pos4_pw_ownerok(text),
  public.pos4_pw_store(text, text) from public, anon, authenticated;
revoke all on function public.pos4_staff_pwcheck(text, text), public.pos4_staff_ownerstat(), public.pos4_staff_ownerset(text, text, text),
  public.pos4_staff_pwview(text), public.pos4_staff_pwset(text, text, text) from public, anon;
grant execute on function public.pos4_staff_pwcheck(text, text), public.pos4_staff_ownerstat(), public.pos4_staff_ownerset(text, text, text),
  public.pos4_staff_pwview(text), public.pos4_staff_pwset(text, text, text) to authenticated;

-- Copy today's password hashes from the shared users data (they keep working; each becomes viewable after one sign-in).
insert into public.pos4_pw (user_id, legacy)
select d.id, jsonb_build_object('salt', d.data -> 'pw' ->> 'salt', 'iter', (d.data -> 'pw' ->> 'iter')::int, 'hash', d.data -> 'pw' ->> 'hash')
from public.pos4_docs d
where d.collection = 'users' and d.data -> 'pw' ? 'hash' and not coalesce((d.data ->> 'removed')::boolean, false)
on conflict (user_id) do nothing;
