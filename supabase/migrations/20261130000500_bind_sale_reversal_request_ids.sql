-- Bind a sale reversal request ID to the exact sale it reverses. The stock
-- mutation table alone cannot prove which sale a positive delta belonged to
-- after the sale row has been deleted, so retries use this durable mapping.
create table if not exists public.product_sale_reversals_v3 (
  request_id uuid primary key,
  user_id uuid not null,
  sale_id text not null,
  product_id text not null,
  qty integer not null check (qty > 0),
  resulting_qty integer not null,
  server_updated_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.product_sale_reversals_v3 enable row level security;
revoke all on table public.product_sale_reversals_v3 from public, anon, authenticated;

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
  v_reversal public.product_sale_reversals_v3%rowtype;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_sale_id is null or btrim(p_sale_id) = '' then raise exception 'sale_id is required'; end if;
  if p_request_id is null then raise exception 'request_id is required'; end if;

  -- Fast retry path. A request ID is permanently bound to one vendor + sale.
  select r.* into v_reversal
  from public.product_sale_reversals_v3 r
  where r.request_id = p_request_id;
  if found then
    if v_reversal.user_id <> v_uid or v_reversal.sale_id <> p_sale_id then
      raise exception 'request_id payload mismatch';
    end if;
    resulting_qty := v_reversal.resulting_qty;
    server_updated_at := v_reversal.server_updated_at;
    return next; return;
  end if;

  -- Serialize two devices attempting to reverse the same sale.
  select s.* into v_sale
  from public.sales s
  where s.id = p_sale_id and s.user_id = v_uid
  limit 1
  for update;

  if not found then
    -- The first concurrent caller may have committed while this caller waited
    -- for the sale lock. Re-check the mapping before reporting not found.
    select r.* into v_reversal
    from public.product_sale_reversals_v3 r
    where r.request_id = p_request_id;
    if found then
      if v_reversal.user_id <> v_uid or v_reversal.sale_id <> p_sale_id then
        raise exception 'request_id payload mismatch';
      end if;
      resulting_qty := v_reversal.resulting_qty;
      server_updated_at := v_reversal.server_updated_at;
      return next; return;
    end if;
    raise exception 'Sale not found';
  end if;

  -- A stock request ID already used outside this reversal is never accepted,
  -- even if its product and positive delta happen to match this sale.
  if exists (
    select 1 from public.product_stock_mutations_v3 m
    where m.request_id = p_request_id
  ) then
    raise exception 'request_id already used by another stock mutation';
  end if;

  select * into v_stock
  from public.qs_apply_stock_delta_v3(v_sale.product_id, v_sale.qty, p_request_id);

  insert into public.product_sale_reversals_v3(
    request_id,user_id,sale_id,product_id,qty,resulting_qty,server_updated_at
  )
  values(
    p_request_id,v_uid,v_sale.id,v_sale.product_id,v_sale.qty,
    v_stock.resulting_qty,v_stock.server_updated_at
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
