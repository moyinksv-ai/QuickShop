-- Product deletion is a single owner-scoped operation: remove sales history,
-- vendor listing, and product only after the optimistic version check succeeds.
create or replace function public.qs_delete_product_v3(
  p_product_id text,
  p_expected_updated_at timestamptz,
  p_request_id uuid
)
returns table(status text, server_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  v_existing_updated_at timestamptz;
  v_mutation public.qs_mutation_requests_v3%rowtype;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if p_product_id is null or p_product_id !~ '^[A-Za-z0-9_-]{1,64}$' then raise exception 'Invalid product id'; end if;
  if p_request_id is null then raise exception 'request_id is required'; end if;

  select m.* into v_mutation from public.qs_mutation_requests_v3 m
  where m.request_id = p_request_id;
  if found then
    if v_mutation.user_id <> v_uid or v_mutation.entity_type <> 'product_delete'
       or v_mutation.entity_id <> p_product_id
       or v_mutation.expected_updated_at is distinct from p_expected_updated_at then
      raise exception 'request_id payload mismatch';
    end if;
    status := 'applied'; server_updated_at := v_mutation.server_updated_at;
    return next; return;
  end if;

  select p.updated_at into v_existing_updated_at
  from public.products p
  where p.id = p_product_id and p.user_id = v_uid
  for update;

  if not found then
    if exists (select 1 from public.products p where p.id = p_product_id) then
      status := 'conflict'; server_updated_at := null; return next; return;
    end if;
    insert into public.qs_mutation_requests_v3(request_id,user_id,entity_type,entity_id,expected_updated_at)
    values(p_request_id,v_uid,'product_delete',p_product_id,p_expected_updated_at);
    status := 'already_deleted'; server_updated_at := null; return next; return;
  end if;

  if p_expected_updated_at is null
     or date_trunc('milliseconds',v_existing_updated_at) is distinct from date_trunc('milliseconds',p_expected_updated_at) then
    status := 'conflict'; server_updated_at := v_existing_updated_at; return next; return;
  end if;

  -- Sales are history for this product, not stock reversals. Delete them in
  -- the same transaction before deleting the product (FK is ON DELETE SET NULL).
  delete from public.sales s
  where s.user_id = v_uid and s.product_id = p_product_id;

  delete from public.qs_vendor_listings vl
  where vl.vendor_id = v_uid and vl.local_product_id = p_product_id;
  delete from public.products p where p.id = p_product_id and p.user_id = v_uid;

  insert into public.qs_mutation_requests_v3(request_id,user_id,entity_type,entity_id,expected_updated_at)
  values(p_request_id,v_uid,'product_delete',p_product_id,p_expected_updated_at);

  status := 'applied'; server_updated_at := null; return next;
end;
$function$;

revoke all on function public.qs_delete_product_v3(text,timestamptz,uuid) from public, anon;
grant execute on function public.qs_delete_product_v3(text,timestamptz,uuid) to authenticated;
