-- Fix sale sync: qs_record_sale_v3 previously selected the two-column
-- stock result into product_stock_mutations_v3%rowtype. The first returned
-- value (integer resulting_qty) was coerced into the rowtype's first UUID
-- field, producing 22P02 (for example: invalid input syntax for type uuid: "8").
-- Assign the stock RPC's authoritative return values explicitly.

create or replace function public.qs_record_sale_v3(p_sale jsonb, p_request_id uuid)
returns table(resulting_qty integer, server_updated_at timestamptz)
language plpgsql
security definer
set search_path to ''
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
  v_resulting_qty integer;
  v_server_updated_at timestamptz;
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

  -- qs_apply_stock_delta_v3 returns (resulting_qty, server_updated_at).
  -- Do not SELECT it into product_stock_mutations_v3%rowtype: its first
  -- column is request_id (uuid), so the integer quantity would be coerced
  -- into uuid and fail with 22P02.
  select stock.resulting_qty, stock.server_updated_at
    into v_resulting_qty, v_server_updated_at
  from public.qs_apply_stock_delta_v3(v_product_id, -v_qty, p_request_id) stock;

  insert into public.sales(
    id,user_id,product_id,qty,price,cost,sale_date,
    product_name,barcode,category,payment_method
  ) values (
    v_sale_id,v_uid,v_product_id,v_qty,v_price,v_cost,v_sale_date,
    v_product_name,v_barcode,v_category,v_payment_method
  );

  resulting_qty := v_resulting_qty;
  server_updated_at := v_server_updated_at;
  return next;
end;
$function$;

revoke all on function public.qs_record_sale_v3(jsonb, uuid) from anon;
revoke all on function public.qs_record_sale_v3(jsonb, uuid) from public;
grant execute on function public.qs_record_sale_v3(jsonb, uuid) to authenticated;