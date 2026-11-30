-- Harden sale reversal idempotency after the initial v3 migration.
-- This is intentionally a CREATE OR REPLACE only: no existing sale or stock
-- data is modified. Apply before enabling the corresponding client release.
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

  -- Lock the sale first. If it still exists, a request id already recorded
  -- must prove that it is the reversal of this exact sale; otherwise a
  -- request-id reuse from an unrelated stock mutation is rejected.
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

    select * into v_stock
    from public.qs_apply_stock_delta_v3(
      v_sale.product_id, v_sale.qty, p_request_id
    );

    delete from public.sales
    where id = p_sale_id and user_id = v_uid;

    resulting_qty := v_stock.resulting_qty;
    server_updated_at := v_stock.server_updated_at;
    return next;
    return;
  end if;

  -- The sale may already have been removed by a successful reversal whose
  -- response was lost. In that case the durable positive stock mutation is
  -- the idempotency record. Never accept a negative or mismatched mutation.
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
end;
$function$;


revoke all on function public.qs_reverse_sale_v3(text,uuid) from public, anon;
grant execute on function public.qs_reverse_sale_v3(text,uuid) to authenticated;
