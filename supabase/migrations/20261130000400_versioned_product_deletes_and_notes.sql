-- Version-aware deletes and notes. All writes are owner-scoped, compare-and-set
-- operations. Request IDs make successful responses safe to retry after a lost
-- network response. Conflicts are returned as data and never overwrite newer rows.

create table if not exists public.qs_mutation_requests_v3 (
  request_id uuid primary key,
  user_id uuid not null,
  entity_type text not null check (entity_type in ('product_delete','note_upsert','note_delete')),
  entity_id text not null,
  expected_updated_at timestamptz,
  server_updated_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

alter table public.qs_mutation_requests_v3 enable row level security;
revoke all on table public.qs_mutation_requests_v3 from public, anon, authenticated;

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

  delete from public.qs_vendor_listings vl
  where vl.vendor_id = v_uid and vl.local_product_id = p_product_id;
  delete from public.products p where p.id = p_product_id and p.user_id = v_uid;

  insert into public.qs_mutation_requests_v3(request_id,user_id,entity_type,entity_id,expected_updated_at)
  values(p_request_id,v_uid,'product_delete',p_product_id,p_expected_updated_at);

  status := 'applied'; server_updated_at := null; return next;
end;
$function$;

create or replace function public.qs_sync_notes_v3(rows jsonb)
returns table(id uuid, status text, server_updated_at timestamptz)
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_uid uuid := auth.uid();
  r jsonb;
  v_id uuid;
  v_request_id uuid;
  v_expected_updated_at timestamptz;
  v_existing_updated_at timestamptz;
  v_mutation public.qs_mutation_requests_v3%rowtype;
  v_title text;
  v_content text;
  v_created_at timestamptz;
begin
  if v_uid is null then raise exception 'Authentication required'; end if;
  if rows is null or jsonb_typeof(rows) <> 'array' then raise exception 'rows must be a JSON array'; end if;

  for r in select value from jsonb_array_elements(rows)
  loop
    begin
      v_id := (r->>'id')::uuid;
      v_request_id := (r->>'request_id')::uuid;
      v_expected_updated_at := nullif(r->>'expected_updated_at','')::timestamptz;
      v_created_at := coalesce(nullif(r->>'created_at','')::timestamptz,clock_timestamp());
    exception when others then raise exception 'Invalid note identifiers or timestamps'; end;

    if v_id is null or v_request_id is null then raise exception 'Note id and request_id are required'; end if;
    v_title := nullif(left(coalesce(r->>'title',''),200),'');
    v_content := left(coalesce(r->>'content',''),10000);

    select m.* into v_mutation from public.qs_mutation_requests_v3 m
    where m.request_id = v_request_id;
    if found then
      if v_mutation.user_id <> v_uid or v_mutation.entity_type <> 'note_upsert'
         or v_mutation.entity_id <> v_id::text
         or v_mutation.expected_updated_at is distinct from v_expected_updated_at then
        raise exception 'request_id payload mismatch';
      end if;
      id := v_id; status := 'applied'; server_updated_at := v_mutation.server_updated_at;
      return next; continue;
    end if;

    select n.updated_at into v_existing_updated_at
    from public.notes n where n.id = v_id and n.user_id = v_uid
    for update;

    if found then
      if v_expected_updated_at is null
         or date_trunc('milliseconds',v_existing_updated_at) <> date_trunc('milliseconds',v_expected_updated_at) then
        id := v_id; status := 'conflict'; server_updated_at := v_existing_updated_at;
        return next; continue;
      end if;
      update public.notes n set title=v_title, content=v_content, updated_at=clock_timestamp()
      where n.id=v_id and n.user_id=v_uid
      returning n.updated_at into v_existing_updated_at;
    else
      if exists(select 1 from public.notes n where n.id=v_id) or v_expected_updated_at is not null then
        id := v_id; status := 'conflict'; server_updated_at := null;
        return next; continue;
      end if;
      insert into public.notes(id,user_id,title,content,created_at,updated_at)
      values(v_id,v_uid,v_title,v_content,v_created_at,clock_timestamp())
      returning updated_at into v_existing_updated_at;
    end if;

    insert into public.qs_mutation_requests_v3(request_id,user_id,entity_type,entity_id,expected_updated_at,server_updated_at)
    values(v_request_id,v_uid,'note_upsert',v_id::text,v_expected_updated_at,v_existing_updated_at);

    id := v_id; status := 'applied'; server_updated_at := v_existing_updated_at;
    return next;
  end loop;
end;
$function$;

create or replace function public.qs_delete_note_v3(
  p_note_id uuid,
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
  if p_note_id is null or p_request_id is null then raise exception 'note_id and request_id are required'; end if;

  select m.* into v_mutation from public.qs_mutation_requests_v3 m
  where m.request_id = p_request_id;
  if found then
    if v_mutation.user_id <> v_uid or v_mutation.entity_type <> 'note_delete'
       or v_mutation.entity_id <> p_note_id::text
       or v_mutation.expected_updated_at is distinct from p_expected_updated_at then
      raise exception 'request_id payload mismatch';
    end if;
    status := 'applied'; server_updated_at := v_mutation.server_updated_at;
    return next; return;
  end if;

  select n.updated_at into v_existing_updated_at
  from public.notes n where n.id=p_note_id and n.user_id=v_uid
  for update;

  if not found then
    if exists(select 1 from public.notes n where n.id=p_note_id) then
      status := 'conflict'; server_updated_at := null; return next; return;
    end if;
    insert into public.qs_mutation_requests_v3(request_id,user_id,entity_type,entity_id,expected_updated_at)
    values(p_request_id,v_uid,'note_delete',p_note_id::text,p_expected_updated_at);
    status := 'already_deleted'; server_updated_at := null; return next; return;
  end if;

  if p_expected_updated_at is null
     or date_trunc('milliseconds',v_existing_updated_at) is distinct from date_trunc('milliseconds',p_expected_updated_at) then
    status := 'conflict'; server_updated_at := v_existing_updated_at; return next; return;
  end if;

  delete from public.notes n where n.id=p_note_id and n.user_id=v_uid;
  insert into public.qs_mutation_requests_v3(request_id,user_id,entity_type,entity_id,expected_updated_at)
  values(p_request_id,v_uid,'note_delete',p_note_id::text,p_expected_updated_at);

  status := 'applied'; server_updated_at := null; return next;
end;
$function$;

revoke all on function public.qs_delete_product_v3(text,timestamptz,uuid) from public, anon;
revoke all on function public.qs_sync_notes_v3(jsonb) from public, anon;
revoke all on function public.qs_delete_note_v3(uuid,timestamptz,uuid) from public, anon;
grant execute on function public.qs_delete_product_v3(text,timestamptz,uuid) to authenticated;
grant execute on function public.qs_sync_notes_v3(jsonb) to authenticated;
grant execute on function public.qs_delete_note_v3(uuid,timestamptz,uuid) to authenticated;
