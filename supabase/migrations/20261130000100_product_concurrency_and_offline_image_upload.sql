create or replace function public.qs_upsert_products_and_listings_v3(rows jsonb)
returns table(id text, status text, server_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  r jsonb;
  v_product_id text;
  v_name text;
  v_category text;
  v_canonical_id uuid;
  v_requested_canonical uuid;
  v_existing_canonical uuid;
  v_existing_normalized text;
  v_slug text;
  v_normalized text;
  v_existing_updated_at timestamptz;
  v_expected_updated_at timestamptz;
  v_existing_product boolean;
  v_was_insert boolean;
begin
  if v_uid is null then
    raise exception 'Authentication required';
  end if;
  if rows is null or jsonb_typeof(rows) <> 'array' then
    raise exception 'rows must be a JSON array';
  end if;

  for r in select value from jsonb_array_elements(rows)
  loop
    v_product_id := nullif(btrim(r->>'id'),'');
    v_name := nullif(btrim(r->>'name'),'');
    v_category := coalesce(nullif(btrim(r->>'category'),''),'Others');

    if v_product_id is null or v_product_id !~ '^[A-Za-z0-9_-]{1,64}$' then
      raise exception 'Invalid product id';
    end if;
    if v_name is null or char_length(v_name) > 200 then
      raise exception 'Invalid product name';
    end if;
    if coalesce((r->>'price')::numeric,0) < 0
       or coalesce((r->>'cost')::numeric,0) < 0
       or coalesce((r->>'qty')::integer,0) < 0 then
      raise exception 'Negative product values are not allowed';
    end if;

    v_expected_updated_at := null;
    begin
      if nullif(r->>'expected_updated_at','') is not null then
        v_expected_updated_at := (r->>'expected_updated_at')::timestamptz;
      end if;
    exception when invalid_text_representation then
      raise exception 'Invalid expected_updated_at';
    end;

    select p.updated_at into v_existing_updated_at
    from public.products p
    where p.id = v_product_id
      and p.user_id = v_uid
    limit 1
    for update;

    v_existing_product := found;
    v_was_insert := not v_existing_product;

    if not v_was_insert then
      if v_expected_updated_at is null
         or date_trunc('milliseconds', v_existing_updated_at)
            <> date_trunc('milliseconds', v_expected_updated_at) then
        id := v_product_id;
        status := 'conflict';
        server_updated_at := v_existing_updated_at;
        return next;
        continue;
      end if;

      update public.products
      set name = v_name,
          barcode = nullif(r->>'barcode',''),
          description = nullif(r->>'description',''),
          price = coalesce((r->>'price')::numeric,0),
          cost = coalesce((r->>'cost')::numeric,0),
          qty = coalesce((r->>'qty')::integer,0),
          category = v_category,
          image_url = nullif(r->>'image_url',''),
          image_url2 = nullif(r->>'image_url2',''),
          icon = nullif(r->>'icon',''),
          updated_at = clock_timestamp()
      where id = v_product_id
        and user_id = v_uid
        and date_trunc('milliseconds', updated_at)
            = date_trunc('milliseconds', v_expected_updated_at);

      if not found then
        select p.updated_at into v_existing_updated_at
        from public.products p
        where p.id = v_product_id
          and p.user_id = v_uid;
        id := v_product_id;
        status := 'conflict';
        server_updated_at := v_existing_updated_at;
        return next;
        continue;
      end if;
    else
      if v_expected_updated_at is not null then
        id := v_product_id;
        status := 'conflict';
        server_updated_at := null;
        return next;
        continue;
      end if;

      insert into public.products (
        id,user_id,name,barcode,description,price,cost,qty,category,
        image_url,image_url2,icon,created_at,updated_at
      )
      values (
        v_product_id,v_uid,nullif(v_name,''),nullif(r->>'barcode',''),
        nullif(r->>'description',''),coalesce((r->>'price')::numeric,0),
        coalesce((r->>'cost')::numeric,0),coalesce((r->>'qty')::integer,0),
        v_category,nullif(r->>'image_url',''),nullif(r->>'image_url2',''),
        nullif(r->>'icon',''),coalesce((r->>'created_at')::timestamptz,now()),
        clock_timestamp()
      )
      on conflict (id) do nothing;

      if not exists (
        select 1 from public.products p
        where p.id = v_product_id and p.user_id = v_uid
      ) then
        raise exception 'Product id belongs to another vendor';
      end if;
    end if;

    select p.updated_at into v_existing_updated_at
    from public.products p
    where p.id = v_product_id and p.user_id = v_uid;

    v_requested_canonical := null;
    begin
      if nullif(r->>'canonical_id','') is not null then
        v_requested_canonical := (r->>'canonical_id')::uuid;
      end if;
    exception when invalid_text_representation then
      v_requested_canonical := null;
    end;

    v_existing_canonical := null;
    v_existing_normalized := null;

    select vl.canonical_id, cp.normalized
      into v_existing_canonical, v_existing_normalized
    from public.qs_vendor_listings vl
    join public.qs_canonical_products cp on cp.id = vl.canonical_id
    where vl.vendor_id = v_uid
      and vl.local_product_id = v_product_id
    limit 1;

    v_normalized := public.qs_normalize_name(v_name);
    v_slug := public.qs_to_slug(v_normalized);

    if v_requested_canonical is not null
       and exists (select 1 from public.qs_canonical_products cp where cp.id = v_requested_canonical)
    then
      v_canonical_id := v_requested_canonical;
    elsif v_existing_canonical is not null and v_existing_normalized = v_normalized then
      v_canonical_id := v_existing_canonical;
    else
      insert into public.qs_canonical_products(slug,display_name,normalized,category)
      values(v_slug,v_name,v_normalized,v_category)
      on conflict (slug) do nothing;

      select cp.id into v_canonical_id
      from public.qs_canonical_products cp
      where cp.slug = v_slug
      limit 1;
    end if;

    if v_canonical_id is null then
      raise exception 'Could not resolve canonical product';
    end if;

    insert into public.qs_vendor_listings(
      canonical_id,vendor_id,vendor_store_id,local_product_id,
      name,price,category,image_url
    )
    values(
      v_canonical_id,v_uid,v_uid::text,v_product_id,
      v_name,coalesce((r->>'price')::numeric,0),v_category,
      nullif(r->>'image_url','')
    )
    on conflict (vendor_id,local_product_id) do update set
      canonical_id = excluded.canonical_id,
      vendor_store_id = excluded.vendor_store_id,
      name = excluded.name,
      price = excluded.price,
      category = excluded.category,
      image_url = excluded.image_url,
      updated_at = now();

    id := v_product_id;
    status := 'applied';
    server_updated_at := v_existing_updated_at;
    return next;
  end loop;
end;
$function$;

revoke all on function public.qs_upsert_products_and_listings_v3(jsonb) from public, anon;
grant execute on function public.qs_upsert_products_and_listings_v3(jsonb) to authenticated;

-- Atomic, idempotent stock intent for restocks, sales and reversals.
-- The client never computes a new absolute quantity for these operations.
create table if not exists public.product_stock_mutations_v3 (
  request_id uuid primary key,
  user_id uuid not null references public.profiles(id),
  product_id text not null,
  delta integer not null check (delta <> 0 and delta between -1000000 and 1000000),
  resulting_qty integer not null,
  created_at timestamptz not null default now()
);

alter table public.product_stock_mutations_v3 enable row level security;

revoke all on table public.product_stock_mutations_v3 from anon, authenticated, public;

create or replace function public.qs_apply_stock_delta_v3(
  p_product_id text,
  p_delta integer,
  p_request_id uuid
)
returns table(resulting_qty integer, server_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_existing public.product_stock_mutations_v3%rowtype;
  v_qty integer;
  v_updated_at timestamptz;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_request_id is null then raise exception 'request_id is required'; end if;
  if p_product_id is null or p_product_id !~ '^[A-Za-z0-9_-]{1,64}$' then
    raise exception 'Invalid product id';
  end if;
  if p_delta is null or p_delta = 0 or abs(p_delta) > 1000000 then
    raise exception 'Invalid stock delta';
  end if;

  select m.* into v_existing
  from public.product_stock_mutations_v3 m
  where m.request_id = p_request_id
    and m.user_id = v_uid
  limit 1;

  if found then
    if v_existing.product_id <> p_product_id or v_existing.delta <> p_delta then
      raise exception 'request_id payload mismatch';
    end if;
    resulting_qty := v_existing.resulting_qty;
    select p.updated_at into server_updated_at
    from public.products p
    where p.id = p_product_id and p.user_id = v_uid;
    return next;
    return;
  end if;

  -- The row lock serializes competing stock intents. The quantity check is
  -- evaluated after the lock, so two sellers cannot both spend the same units.
  select p.qty, p.updated_at into v_qty, v_updated_at
  from public.products p
  where p.id = p_product_id and p.user_id = v_uid
  for update;

  if not found then raise exception 'Product not found'; end if;

  if v_qty + p_delta < 0 then
    raise exception 'Insufficient stock';
  end if;

  v_qty := v_qty + p_delta;
  update public.products
  set qty = v_qty, updated_at = now()
  where id = p_product_id and user_id = v_uid
  returning updated_at into v_updated_at;

  insert into public.product_stock_mutations_v3(
    request_id,user_id,product_id,delta,resulting_qty
  ) values (
    p_request_id,v_uid,p_product_id,p_delta,v_qty
  );

  resulting_qty := v_qty;
  server_updated_at := v_updated_at;
  return next;
end;
$function$;

revoke all on function public.qs_apply_stock_delta_v3(text,integer,uuid) from public, anon;
grant execute on function public.qs_apply_stock_delta_v3(text,integer,uuid) to authenticated;

-- Sale is a stock mutation plus a sale record in one transaction. The sale id
-- is the idempotency key, so retrying after a dropped response cannot deduct
-- stock twice.
create or replace function public.qs_record_sale_v3(p_sale jsonb, p_request_id uuid)
returns table(resulting_qty integer, server_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_existing public.sales%rowtype;
  v_sale_id text;
  v_product_id text;
  v_qty integer;
  v_price numeric;
  v_cost numeric;
  v_sale_date timestamptz;
  v_product_name text;
  v_barcode text;
  v_category text;
  v_payment_method text;
  v_stock public.product_stock_mutations_v3%rowtype;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_request_id is null then raise exception 'request_id is required'; end if;

  v_sale_id := nullif(btrim(p_sale->>'id'),'');
  v_product_id := nullif(btrim(p_sale->>'product_id'),'');
  v_qty := (p_sale->>'qty')::integer;
  v_price := (p_sale->>'price')::numeric;
  v_cost := (p_sale->>'cost')::numeric;
  v_sale_date := coalesce((p_sale->>'sale_date')::timestamptz, now());
  v_product_name := nullif(p_sale->>'product_name','');
  v_barcode := nullif(p_sale->>'barcode','');
  v_category := nullif(p_sale->>'category','');
  v_payment_method := nullif(p_sale->>'payment_method','');

  if v_sale_id is null or v_product_id is null or v_qty is null or v_qty <= 0 then
    raise exception 'Invalid sale payload';
  end if;

  select s.* into v_existing
  from public.sales s
  where s.id = v_sale_id and s.user_id = v_uid
  limit 1;

  if found then
    if v_existing.product_id <> v_product_id or v_existing.qty <> v_qty then
      raise exception 'sale id payload mismatch';
    end if;
    select p.qty, p.updated_at into resulting_qty, server_updated_at
    from public.products p
    where p.id = v_product_id and p.user_id = v_uid;
    return next;
    return;
  end if;

  -- A request id that has already mutated stock must not be reused for a
  -- different sale. The stock helper is intentionally generic, so enforce
  -- the sale-specific idempotency boundary here as well.
  if exists (
    select 1
    from public.product_stock_mutations_v3 m
    where m.request_id = p_request_id
      and m.user_id = v_uid
  ) then
    raise exception 'request_id already used by another stock mutation';
  end if;

  -- Apply the stock mutation first. If the sale insert below fails, the
  -- transaction rolls the stock change back as well.
  select * into v_stock
  from public.qs_apply_stock_delta_v3(
    v_product_id, -v_qty, p_request_id
  );

  insert into public.sales(
    id,user_id,product_id,qty,price,cost,sale_date,
    product_name,barcode,category,payment_method
  ) values (
    v_sale_id,v_uid,v_product_id,v_qty,v_price,v_cost,v_sale_date,
    v_product_name,v_barcode,v_category,v_payment_method
  );

  resulting_qty := v_stock.resulting_qty;
  server_updated_at := v_stock.server_updated_at;
  return next;
end;
$function$;

revoke all on function public.qs_record_sale_v3(jsonb,uuid) from public, anon;
grant execute on function public.qs_record_sale_v3(jsonb,uuid) to authenticated;


create or replace function public.qs_reverse_sale_v3(
  p_sale_id text,
  p_request_id uuid
)
returns table(resulting_qty integer, server_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_sale public.sales%rowtype;
  v_stock public.product_stock_mutations_v3%rowtype;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_sale_id is null or btrim(p_sale_id) = '' then raise exception 'sale_id is required'; end if;
  if p_request_id is null then raise exception 'request_id is required'; end if;

  -- First locate and lock the sale. If it still exists, this request id
  -- belongs to this reversal attempt and must be validated against that sale.
  -- If the sale is already gone, the existing stock mutation is the safe
  -- idempotent completion record for a prior successful reversal.
  select s.* into v_sale
  from public.sales s
  where s.id = p_sale_id and s.user_id = v_uid
  limit 1
  for update;

  if found then
    select m.* into v_stock
    from public.product_stock_mutations_v3 m
    where m.request_id = p_request_id and m.user_id = v_uid
    limit 1;

    if found then
      if v_stock.product_id <> v_sale.product_id or v_stock.delta <> v_sale.qty then
        raise exception 'request_id payload mismatch';
      end if;
      resulting_qty := v_stock.resulting_qty;
      select p.updated_at into server_updated_at
      from public.products p
      where p.id = v_sale.product_id and p.user_id = v_uid;
      return next;
      return;
    end if;
  else
    select m.* into v_stock
    from public.product_stock_mutations_v3 m
    where m.request_id = p_request_id and m.user_id = v_uid
    limit 1;

    if found then
      if v_stock.product_id is null or v_stock.delta <= 0 then
        raise exception 'request_id payload mismatch';
      end if;
      resulting_qty := v_stock.resulting_qty;
      select p.updated_at into server_updated_at
      from public.products p
      where p.id = v_stock.product_id and p.user_id = v_uid;
      return next;
      return;
    end if;

    raise exception 'Sale not found';
  end if;

  select * into v_stock
  from public.qs_apply_stock_delta_v3(
    v_sale.product_id, v_sale.qty, p_request_id
  );

  delete from public.sales
  from public.sales s
  where s.id = p_sale_id and s.user_id = v_uid
  limit 1
  for update;

  if not found then
    raise exception 'Sale not found';
  end if;

  select * into v_stock
  from public.qs_apply_stock_delta_v3(
    v_sale.product_id, v_sale.qty, p_request_id
  );

  delete from public.sales
  where id = p_sale_id and user_id = v_uid;

  resulting_qty := v_stock.resulting_qty;
  server_updated_at := v_stock.server_updated_at;
  return next;
end;
$function$;

revoke all on function public.qs_reverse_sale_v3(text,uuid) from public, anon;
grant execute on function public.qs_reverse_sale_v3(text,uuid) to authenticated;
