-- Tuna Republik POS: customer QR ordering (website /order?b=<branch>[&t=<table>]).
-- Customers are not signed in. They reach the shared table only through these functions:
--   pos4_pub_menu(branch)        online menu (no photos), VAT settings, which digital payments are on
--   pos4_pub_photos()            online menu photos {id: dataURL}
--   pos4_pub_payqr(branch, m)    one payment QR image
--   pos4_pub_order(p)            place an order: prices are taken from the online menu here, never from the phone;
--                                it lands in collection 'online' as PENDING and waits for staff to accept it
--   pos4_pub_status(id, token)   the customer's own order progress (needs the secret token returned at placing)
-- Nothing else is readable or writable without a POS staff sign-in.

create or replace function public.pos4__branch_ok(p_branch text) returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(p_branch, '') in ('Main', 'Makati', 'Cebu')
    or exists (select 1 from public.pos4_docs c,
                 jsonb_array_elements_text(case when jsonb_typeof(c.data->'branchExtra') = 'array' then c.data->'branchExtra' else '[]'::jsonb end) b
               where c.collection = 'config' and c.id = 'main' and b = p_branch);
$$;

-- the payment accounts in force for a branch: its own (when it has 'own' on) or the All branches set
create or replace function public.pos4__pay(p_branch text) returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select data->'methods' from public.pos4_docs where collection = 'payqr' and id = p_branch and data->>'own' = 'true'),
    (select data->'methods' from public.pos4_docs where collection = 'payqr' and id = 'ALL'),
    '{}'::jsonb);
$$;

create or replace function public.pos4_pub_menu(p_branch text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare cfg jsonb; items jsonb; pay jsonb := '{}'::jsonb; m record;
begin
  if not public.pos4__branch_ok(p_branch) then return jsonb_build_object('ok', false, 'error', 'This QR code is for a branch we can''t find. Ask the staff for help.'); end if;
  select data into cfg from public.pos4_docs where collection = 'config' and id = 'main';
  cfg := coalesce(cfg, '{}'::jsonb);
  if cfg->>'qrOff' = 'true' then return jsonb_build_object('ok', false, 'error', 'Ordering by QR code is closed right now. Please order at the counter.'); end if;
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', id, 'name', left(coalesce(data->>'name', ''), 80), 'category', left(coalesce(nullif(data->>'category', ''), 'Other'), 40),
      'priceCents', (data->>'priceCents')::bigint, 'askPrice', data->>'askPrice' = 'true', 'soldOut', data->>'soldOut' = 'true',
      'isVatable', coalesce(data->>'isVatable', 'true') <> 'false')
      order by coalesce((data->>'sort')::numeric, 0), coalesce((data->>'createdAt')::numeric, 0)), '[]'::jsonb) into items
    from public.pos4_docs
   where collection = 'olmenu' and coalesce(data->>'archived', 'false') <> 'true' and coalesce(data->>'priceCents', '') ~ '^[0-9]{1,9}$';
  for m in select key, value from jsonb_each(public.pos4__pay(p_branch)) loop
    if m.key in ('QRPH', 'GCASH', 'MAYA', 'BANK', 'GRAB', 'SHOPEE') and m.value->>'on' = 'true' then
      pay := pay || jsonb_build_object(m.key, jsonb_build_object('name', left(coalesce(m.value->>'name', ''), 80), 'number', left(coalesce(m.value->>'number', ''), 60),
        'bank', left(coalesce(m.value->>'bank', ''), 60), 'img', coalesce(m.value->>'img', '') like 'data:image/%'));
    end if;
  end loop;
  return jsonb_build_object('ok', true, 'branch', p_branch, 'branchName', coalesce(nullif(cfg->'branchNames'->>p_branch, ''), p_branch),
    'header', coalesce(nullif(cfg->>'receiptHeader', ''), 'Tuna Republik'),
    'vatBps', coalesce((cfg->>'vatBps')::int, 1200), 'vatRegistered', coalesce(cfg->>'vatRegistered', 'true') <> 'false',
    'serviceChargeBps', coalesce((cfg->>'serviceChargeBps')::int, 0), 'items', items, 'pay', pay);
end $$;

create or replace function public.pos4_pub_photos() returns jsonb
language sql stable security definer set search_path = '' as $$
  select coalesce(jsonb_object_agg(id, data->>'imageData'), '{}'::jsonb) from public.pos4_docs
   where collection = 'olmenu' and coalesce(data->>'archived', 'false') <> 'true' and coalesce(data->>'imageData', '') like 'data:image/%';
$$;

create or replace function public.pos4_pub_payqr(p_branch text, p_method text) returns text
language sql stable security definer set search_path = '' as $$
  select case when public.pos4__branch_ok(p_branch) and p_method in ('QRPH', 'GCASH', 'MAYA', 'BANK', 'GRAB', 'SHOPEE')
                   and public.pos4__pay(p_branch)->p_method->>'on' = 'true' and coalesce(public.pos4__pay(p_branch)->p_method->>'img', '') like 'data:image/%'
              then public.pos4__pay(p_branch)->p_method->>'img' end;
$$;

create or replace function public.pos4_pub_order(p jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare
  cfg jsonb; bid text; typ text; tbl int; nm text; ph text; addr text; wh text; nt text; pm text; pref text := ''; pay jsonb; hdr jsonb; ip text := '';
  ln jsonb; it jsonb; q int; lines jsonb := '[]'::jsonb; gross bigint := 0; sc bigint; total bigint; nid text; ref text := 'W-'; tok text; nowms bigint;
  chars constant text := 'ACDEFGHJKMNPQRTUVWXY34679'; i int;
begin
  if p is null or jsonb_typeof(p) <> 'object' or length(p::text) > 20000 then raise exception 'Your order is too large'; end if;
  bid := p->>'branch';
  if not public.pos4__branch_ok(bid) then raise exception 'This branch is not taking orders'; end if;
  select data into cfg from public.pos4_docs where collection = 'config' and id = 'main';
  cfg := coalesce(cfg, '{}'::jsonb);
  if cfg->>'qrOff' = 'true' then raise exception 'Ordering by QR code is closed right now. Please order at the counter.'; end if;

  typ := coalesce(p->>'type', 'PICK_UP');
  if typ not in ('PICK_UP', 'LOCAL_DELIVERY', 'DINE_IN') then raise exception 'Choose pick-up or delivery'; end if;
  if typ = 'DINE_IN' then
    if coalesce(p->>'table', '') !~ '^[0-9]{1,3}$' or (p->>'table')::int < 1 or (p->>'table')::int > 200 then raise exception 'Scan the QR code on your table again'; end if;
    tbl := (p->>'table')::int;
  end if;
  nm := left(btrim(regexp_replace(coalesce(p->>'name', ''), '[[:cntrl:]]', ' ', 'g')), 60);
  ph := left(btrim(regexp_replace(coalesce(p->>'phone', ''), '[^0-9+ ()-]', '', 'g')), 20);
  addr := left(btrim(regexp_replace(coalesce(p->>'addr', ''), '[[:cntrl:]]', ' ', 'g')), 300);
  nt := left(btrim(regexp_replace(coalesce(p->>'notes', ''), '[[:cntrl:]]', ' ', 'g')), 300);
  wh := coalesce(p->>'when', ''); if wh !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then wh := ''; end if;
  if typ = 'DINE_IN' then
    if nm = '' then nm := 'Table ' || tbl; end if;
    if ph <> '' and length(regexp_replace(ph, '[^0-9]', '', 'g')) < 7 then raise exception 'Enter a mobile number we can call or text, or leave it blank'; end if;
    wh := '';
  else
    if nm = '' then raise exception 'Enter your name'; end if;
    if length(regexp_replace(ph, '[^0-9]', '', 'g')) < 7 then raise exception 'Enter a mobile number we can call or text'; end if;
    if typ = 'LOCAL_DELIVERY' and length(addr) < 5 then raise exception 'Enter the delivery address'; end if;
  end if;
  if typ <> 'LOCAL_DELIVERY' then addr := ''; end if;

  -- limits against floods: per phone connection, and per branch waiting list
  begin hdr := nullif(current_setting('request.headers', true), '')::jsonb; exception when others then hdr := null; end;
  ip := btrim(split_part(coalesce(hdr->>'cf-connecting-ip', hdr->>'x-real-ip', hdr->>'x-forwarded-for', ''), ',', 1));
  if ip <> '' and (select count(*) from public.pos4_docs where collection = 'online' and data->>'source' = 'QR' and data->>'ipHash' = md5(ip)
                     and updated_at > now() - interval '10 minutes') >= 6 then
    raise exception 'Too many orders from this phone. Please wait a few minutes or order at the counter.'; end if;
  if (select count(*) from public.pos4_docs where collection = 'online' and data->>'source' = 'QR' and data->>'status' = 'PENDING' and data->>'branch' = bid) >= 40 then
    raise exception 'We are very busy right now. Please try again in a few minutes.'; end if;

  if jsonb_typeof(p->'items') is distinct from 'array' or jsonb_array_length(p->'items') = 0 then raise exception 'Your order is empty'; end if;
  if jsonb_array_length(p->'items') > 40 then raise exception 'Your order has too many lines'; end if;
  for ln in select * from jsonb_array_elements(p->'items') loop
    if coalesce(ln->>'qty', '') !~ '^[0-9]{1,2}$' or (ln->>'qty')::int < 1 then raise exception 'Check the quantities in your order'; end if;
    q := (ln->>'qty')::int;
    select data into it from public.pos4_docs where collection = 'olmenu' and id = coalesce(ln->>'id', '');
    if it is null or it->>'archived' = 'true' or coalesce(it->>'priceCents', '') !~ '^[0-9]{1,9}$' then raise exception 'A dish in your order is no longer on the menu. Remove it and try again.'; end if;
    if it->>'soldOut' = 'true' then raise exception '% just sold out. Remove it and try again.', coalesce(it->>'name', 'A dish'); end if;
    lines := lines || jsonb_build_array(jsonb_build_object('productId', ln->>'id', 'name', it->>'name', 'category', coalesce(nullif(it->>'category', ''), 'Other'),
      'unitCents', (it->>'priceCents')::bigint, 'qty', q, 'isVatable', coalesce(it->>'isVatable', 'true') <> 'false'));
    gross := gross + q * (it->>'priceCents')::bigint;
  end loop;
  sc := round(gross * coalesce((cfg->>'serviceChargeBps')::numeric, 0) / 10000);
  total := gross + sc;

  pm := coalesce(nullif(p->>'pay', ''), 'CASH');
  if pm <> 'CASH' then
    if pm not in ('QRPH', 'GCASH', 'MAYA', 'BANK', 'GRAB', 'SHOPEE') then raise exception 'Choose how you will pay'; end if;
    pay := public.pos4__pay(bid)->pm;
    if pay is null or pay->>'on' is distinct from 'true' then raise exception 'That payment method is not available. Choose another one.'; end if;
    pref := upper(left(regexp_replace(coalesce(p->>'payRef', ''), '[^A-Za-z0-9-]', '', 'g'), 40));
    if length(regexp_replace(pref, '-', '', 'g')) < 4 then raise exception 'Pay first, then type the reference number of your payment'; end if;
  end if;

  nowms := floor(extract(epoch from clock_timestamp()) * 1000);
  nid := 'w' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 14);
  tok := replace(gen_random_uuid()::text, '-', '');
  for i in 1..4 loop ref := ref || substr(chars, 1 + floor(random() * length(chars))::int, 1); end loop;
  insert into public.pos4_docs (collection, id, data, updated_at) values ('online', nid, jsonb_build_object(
    'id', nid, 'ref', ref, 'branch', bid, 'status', 'PENDING', 'createdAt', nowms, 'source', 'QR', 'createdByRole', 'CUSTOMER',
    'type', typ, 'table', case when typ = 'DINE_IN' then to_jsonb(tbl::text) else 'null'::jsonb end,
    'customerName', nm, 'customerContact', ph, 'deliveryAddress', addr, 'when', wh, 'notes', nt,
    'payPref', pm, 'payRef', pref, 'items', lines, 'totalCents', total, 'token', tok, 'ipHash', case when ip <> '' then md5(ip) else '' end), now());
  return jsonb_build_object('id', nid, 'ref', ref, 'token', tok, 'totalCents', total);
end $$;

create or replace function public.pos4_pub_status(p_id text, p_token text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare w jsonb; o jsonb;
begin
  if coalesce(p_id, '') = '' or length(coalesce(p_token, '')) < 16 then return null; end if;
  select data into w from public.pos4_docs where collection = 'online' and id = p_id;
  if w is null or w->>'token' is distinct from p_token then return null; end if;
  if coalesce(w->>'orderId', '') <> '' then select data into o from public.pos4_docs where collection = 'orders' and id = w->>'orderId'; end if;
  return jsonb_build_object('ref', w->'ref', 'status', w->'status', 'rejectReason', w->'rejectReason', 'type', w->'type', 'table', w->'table',
    'when', w->'when', 'customerName', w->'customerName', 'payPref', w->'payPref', 'payRef', w->'payRef',
    'totalCents', coalesce(o->'pricing'->'totalCents', w->'totalCents'),
    'items', (select coalesce(jsonb_agg(jsonb_build_object('name', x->'name', 'qty', x->'qty')), '[]'::jsonb) from jsonb_array_elements(coalesce(w->'items', '[]'::jsonb)) x),
    'order', case when o is null then null else jsonb_build_object('status', o->'status', 'kstatus', o->'kstatus') end);
end $$;

revoke all on function public.pos4__branch_ok(text), public.pos4__pay(text) from public, anon, authenticated;
revoke all on function public.pos4_pub_menu(text), public.pos4_pub_photos(), public.pos4_pub_payqr(text, text), public.pos4_pub_order(jsonb), public.pos4_pub_status(text, text) from public;
grant execute on function public.pos4_pub_menu(text), public.pos4_pub_photos(), public.pos4_pub_payqr(text, text), public.pos4_pub_order(jsonb), public.pos4_pub_status(text, text) to anon, authenticated;
