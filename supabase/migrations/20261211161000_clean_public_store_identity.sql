-- Stable public store identity for clean vendor URLs.
--
-- Legacy profiles.slug is intentionally preserved as an alias for previously
-- shared links. New links use public_slug, which is allocated once and cannot
-- be changed through ordinary profile updates.

ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS public_slug text;

CREATE UNIQUE INDEX IF NOT EXISTS profiles_public_slug_key
  ON public.profiles (public_slug)
  WHERE public_slug IS NOT NULL;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_public_slug_format;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_public_slug_format
  CHECK (
    public_slug IS NULL
    OR (
      pg_catalog.char_length(public_slug) BETWEEN 1 AND 60
      AND public_slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    )
  );

-- A trigger protects the stable identity from direct profile UPDATE requests.
-- Only the authenticated allocator RPC sets this transaction-local marker.
CREATE OR REPLACE FUNCTION public.qs_guard_public_slug_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF NEW.public_slug IS DISTINCT FROM OLD.public_slug
     AND pg_catalog.current_setting('qs.public_slug_write', true)
         IS DISTINCT FROM auth.uid()::text THEN
    RAISE EXCEPTION 'public_slug is managed by QuickShop and cannot be changed directly'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.qs_guard_public_slug_immutable() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_guard_public_slug_immutable ON public.profiles;
CREATE TRIGGER profiles_guard_public_slug_immutable
  BEFORE UPDATE OF public_slug ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.qs_guard_public_slug_immutable();

-- Serialize allocations to make numeric suffix selection atomic even when
-- multiple vendors with the same business name share at the same time.
CREATE OR REPLACE FUNCTION public.qs_get_or_create_public_slug()
RETURNS text
LANGUAGE plpgsql
VOLATILE
SECURITY DEFINER
SET search_path = ''
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_existing text;
  v_name text;
  v_base text;
  v_candidate text;
  v_suffix bigint := 2;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required'
      USING ERRCODE = '42501';
  END IF;

  SELECT p.public_slug,
         COALESCE(NULLIF(pg_catalog.btrim(p.business_name), ''),
                  NULLIF(pg_catalog.btrim(p.name), ''),
                  'store')
    INTO v_existing, v_name
  FROM public.profiles AS p
  WHERE p.id = v_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Vendor profile not found'
      USING ERRCODE = 'P0002';
  END IF;

  IF v_existing IS NOT NULL THEN
    RETURN v_existing;
  END IF;

  v_base := pg_catalog.lower(
    pg_catalog.regexp_replace(v_name, '[^a-zA-Z0-9]+', '-', 'g')
  );
  v_base := pg_catalog.regexp_replace(v_base, '(^|-)[0-9]{7,15}($|-)', '-', 'g');
  v_base := pg_catalog.regexp_replace(v_base, '-+', '-', 'g');
  v_base := pg_catalog.btrim(v_base, '-');
  v_base := pg_catalog.left(v_base, 40);
  v_base := pg_catalog.rtrim(v_base, '-');

  IF v_base = '' THEN
    v_base := 'store';
  END IF;

  IF v_base ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}
    'api', 'market', 'search', 'admin', 'r', 'store', 'login', 'signup',
    'account', 'settings', 'dashboard', 'referral', 'activate', 'auth',
    'terms', 'privacy', 'support', 'help', 'about', 'contact', 'pricing',
    'verify', 'reset', 'forgot-password'
  ]) THEN
    v_base := v_base || '-shop';
  END IF;

  -- A single allocator lock also prevents cross-base collisions such as
  -- "shop" + suffix 2 colliding with a vendor whose base is already "shop2".
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('quickshop-public-slug-allocator', 0)
  );

  v_candidate := v_base;
  WHILE EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.public_slug = v_candidate
  ) LOOP
    v_candidate :=
      pg_catalog.left(v_base, 60 - pg_catalog.char_length(v_suffix::text))
      || v_suffix::text;
    v_suffix := v_suffix + 1;
  END LOOP;

  PERFORM pg_catalog.set_config('qs.public_slug_write', v_user_id::text, true);

  UPDATE public.profiles
  SET public_slug = v_candidate
  WHERE id = v_user_id
    AND public_slug IS NULL;

  SELECT p.public_slug
    INTO v_existing
  FROM public.profiles AS p
  WHERE p.id = v_user_id;

  IF v_existing IS NULL THEN
    RAISE EXCEPTION 'Could not allocate public store URL';
  END IF;

  RETURN v_existing;
END;
$function$;

REVOKE ALL ON FUNCTION public.qs_get_or_create_public_slug() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qs_get_or_create_public_slug() TO authenticated;

-- Append the new public identity without changing the existing view's column
-- order or its security_invoker boundary.
CREATE OR REPLACE VIEW public.public_catalog_profiles
WITH (security_invoker = true)
AS
SELECT
  id,
  business_name,
  name,
  tagline,
  is_active,
  avatar_url,
  slug,
  location,
  delivery_available,
  store_sector,
  is_founder,
  subscription_expires,
  public_slug
FROM public.profiles;

-- Keep qs_get_store unchanged for UUID and legacy slug URLs. Clean public
-- paths use a separate resolver so a public_slug can never shadow an older
-- vendor's legacy slug, even if the two strings happen to be equal.
CREATE OR REPLACE FUNCTION public.qs_get_public_store(p_public_slug text)
RETURNS TABLE(
  id uuid,
  business_name text,
  name text,
  tagline text,
  is_active boolean,
  location text,
  delivery_available boolean,
  avatar_url text,
  slug text,
  products jsonb
)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    store.id,
    store.business_name,
    store.name,
    store.tagline,
    store.is_active,
    store.location,
    store.delivery_available,
    store.avatar_url,
    store.slug,
    store.products
  FROM public.public_catalog_profiles AS pcp
  CROSS JOIN LATERAL public.qs_get_store(pcp.id::text) AS store
  WHERE pcp.public_slug = p_public_slug
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.qs_get_public_store(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qs_get_public_store(text) TO anon, authenticated;
 THEN
    v_base := 'store';
  END IF;

  IF v_base = ANY (ARRAY[
    'api', 'market', 'search', 'admin', 'r', 'store', 'login', 'signup',
    'account', 'settings', 'dashboard', 'referral', 'activate', 'auth',
    'terms', 'privacy', 'support', 'help', 'about', 'contact', 'pricing',
    'verify', 'reset', 'forgot-password'
  ]) THEN
    v_base := v_base || '-shop';
  END IF;

  -- A single allocator lock also prevents cross-base collisions such as
  -- "shop" + suffix 2 colliding with a vendor whose base is already "shop2".
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('quickshop-public-slug-allocator', 0)
  );

  v_candidate := v_base;
  WHILE EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.public_slug = v_candidate
  ) LOOP
    v_candidate :=
      pg_catalog.left(v_base, 60 - pg_catalog.char_length(v_suffix::text))
      || v_suffix::text;
    v_suffix := v_suffix + 1;
  END LOOP;

  PERFORM pg_catalog.set_config('qs.public_slug_write', v_user_id::text, true);

  UPDATE public.profiles
  SET public_slug = v_candidate
  WHERE id = v_user_id
    AND public_slug IS NULL;

  SELECT p.public_slug
    INTO v_existing
  FROM public.profiles AS p
  WHERE p.id = v_user_id;

  IF v_existing IS NULL THEN
    RAISE EXCEPTION 'Could not allocate public store URL';
  END IF;

  RETURN v_existing;
END;
$function$;

REVOKE ALL ON FUNCTION public.qs_get_or_create_public_slug() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qs_get_or_create_public_slug() TO authenticated;

-- Append the new public identity without changing the existing view's column
-- order or its security_invoker boundary.
CREATE OR REPLACE VIEW public.public_catalog_profiles
WITH (security_invoker = true)
AS
SELECT
  id,
  business_name,
  name,
  tagline,
  is_active,
  avatar_url,
  slug,
  location,
  delivery_available,
  store_sector,
  is_founder,
  subscription_expires,
  public_slug
FROM public.profiles;

-- Keep qs_get_store unchanged for UUID and legacy slug URLs. Clean public
-- paths use a separate resolver so a public_slug can never shadow an older
-- vendor's legacy slug, even if the two strings happen to be equal.
CREATE OR REPLACE FUNCTION public.qs_get_public_store(p_public_slug text)
RETURNS TABLE(
  id uuid,
  business_name text,
  name text,
  tagline text,
  is_active boolean,
  location text,
  delivery_available boolean,
  avatar_url text,
  slug text,
  products jsonb
)
LANGUAGE sql
STABLE
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT
    store.id,
    store.business_name,
    store.name,
    store.tagline,
    store.is_active,
    store.location,
    store.delivery_available,
    store.avatar_url,
    store.slug,
    store.products
  FROM public.public_catalog_profiles AS pcp
  CROSS JOIN LATERAL public.qs_get_store(pcp.id::text) AS store
  WHERE pcp.public_slug = p_public_slug
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.qs_get_public_store(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.qs_get_public_store(text) TO anon, authenticated;
