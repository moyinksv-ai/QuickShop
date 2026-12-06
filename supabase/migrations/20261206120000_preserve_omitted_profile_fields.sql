-- Preserve profile columns omitted by a partial upsert payload.
-- Email-confirmation signup has no authenticated session before verification;
-- profile hydration therefore happens only after Supabase supplies a verified user.
-- Partial patches must preserve omitted fields, and anonymous callers must not
-- be able to invoke this SECURITY DEFINER function without an auth.uid().

CREATE OR REPLACE FUNCTION public.upsert_my_profile(p jsonb)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_payload jsonb := coalesce(p, '{}'::jsonb);
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '28000';
  END IF;

  INSERT INTO public.profiles (
    id, name, business_name, email, created_at, avatar_url
  )
  VALUES (
    v_user_id,
    CASE WHEN v_payload ? 'name' THEN v_payload->>'name' ELSE NULL END,
    CASE WHEN v_payload ? 'business_name' THEN v_payload->>'business_name' ELSE 'My Store' END,
    CASE WHEN v_payload ? 'email' THEN v_payload->>'email' ELSE NULL END,
    coalesce(nullif(v_payload->>'created_at', '')::timestamptz, now()),
    CASE WHEN v_payload ? 'avatar_url' THEN v_payload->>'avatar_url' ELSE NULL END
  )
  ON CONFLICT (id) DO UPDATE SET
    name = CASE WHEN v_payload ? 'name'
      THEN excluded.name ELSE public.profiles.name END,
    business_name = CASE WHEN v_payload ? 'business_name'
      THEN excluded.business_name ELSE public.profiles.business_name END,
    email = CASE WHEN v_payload ? 'email'
      THEN excluded.email ELSE public.profiles.email END,
    created_at = CASE WHEN nullif(v_payload->>'created_at', '') IS NOT NULL
      THEN excluded.created_at ELSE public.profiles.created_at END,
    avatar_url = CASE WHEN v_payload ? 'avatar_url'
      THEN excluded.avatar_url ELSE public.profiles.avatar_url END;
END;
$function$;

-- Public storefront contact lookup is intentional, but it must use the same
-- vendor eligibility gate as public catalogue reads.
CREATE OR REPLACE FUNCTION public.get_vendor_phone(store_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT phone_number
  FROM public.profiles
  WHERE id = store_id
    AND is_active IS TRUE
    AND (
      is_founder IS TRUE
      OR subscription_expires IS NULL
      OR subscription_expires >= now()
    );
$function$;

REVOKE ALL ON FUNCTION public.get_vendor_phone(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_vendor_phone(uuid) TO anon, authenticated, service_role;

-- This RPC is only for a verified signed-in user's own profile.
-- Keep service_role access for trusted server-side maintenance and the owner.
REVOKE ALL ON FUNCTION public.upsert_my_profile(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_my_profile(jsonb) TO authenticated;

-- These SECURITY DEFINER user-scoped RPCs are not public endpoints. They
-- return or mutate only the current caller's records and should require a
-- verified Supabase user, not merely possession of the publishable API key.
REVOKE ALL ON FUNCTION public.get_my_products() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_products() TO authenticated;

REVOKE ALL ON FUNCTION public.get_my_profile() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_profile() TO authenticated;

REVOKE ALL ON FUNCTION public.upsert_my_products(jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.upsert_my_products(jsonb) TO authenticated;

REVOKE ALL ON FUNCTION public.qs_register_listing(uuid, text, text, text, numeric, text, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qs_register_listing(uuid, text, text, text, numeric, text, uuid) TO authenticated;

-- Trigger/event-trigger helpers are not API endpoints. Their installed
-- triggers continue to invoke them, but direct PostgREST RPC execution is
-- unnecessary for anon or authenticated clients.
REVOKE ALL ON FUNCTION public.handle_activation_referral() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.handle_new_user() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.qs_sync_canonical_image() FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated;
