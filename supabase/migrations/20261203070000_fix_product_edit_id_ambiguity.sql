-- Fix the remaining ambiguous output-parameter references in the product edit branch.
-- The function returns an OUT parameter named "id", so every products-table
-- reference in the UPDATE predicate must be qualified.
CREATE OR REPLACE FUNCTION public.qs_upsert_products_and_listings_v3(rows jsonb)
 RETURNS TABLE(id text, status text, server_updated_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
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
  v_stock_delta integer;
  v_existing_qty integer;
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

    v_stock_delta := null;
    begin
      if nullif(r->>'stock_delta','') is not null then
        v_stock_delta := (r->>'stock_delta')::integer;
      end if;
    exception when invalid_text_representation or numeric_value_out_of_range then
      raise exception 'Invalid stock_delta';
    end;

    if v_stock_delta is not null and abs(v_stock_delta) > 1000000 then
      raise exception 'Invalid stock delta';
    end if;

    select p.updated_at, p.qty
      into v_existing_updated_at, v_existing_qty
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

      if v_stock_delta is not null and v_existing_qty + v_stock_delta < 0 then
        raise exception 'Insufficient stock';
      end if;

      update public.products as pr
      set name = v_name,
          barcode = nullif(r->>'barcode',''),
          description = nullif(r->>'description',''),
          price = coalesce((r->>'price')::numeric,0),
          cost = coalesce((r->>'cost')::numeric,0),
          qty = case
            when v_stock_delta is not null then v_existing_qty + v_stock_delta
            else coalesce((r->>'qty')::integer,0)
          end,
          category = v_category,
          image_url = nullif(r->>'image_url',''),
          image_url2 = nullif(r->>'image_url2',''),
          icon = nullif(r->>'icon',''),
          updated_at = clock_timestamp()
      where pr.id = v_product_id
        and pr.user_id = v_uid
        and date_trunc('milliseconds', pr.updated_at)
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
      on conflict on constraint products_pkey do nothing;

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
$function$
