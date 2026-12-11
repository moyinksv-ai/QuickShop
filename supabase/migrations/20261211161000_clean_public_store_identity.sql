-- Stable public store identity for clean vendor URLs.
--
-- Legacy profiles.slug is intentionally preserved for previously shared links.
-- New links use public_slug, allocated once and immutable through profile APIs.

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

-- Only the authenticated allocator RPC may change public_slug. The transaction-
-- local marker is set inside that SECURITY DEFINER function and reset on commit.
CREATE OR REPLACE FUNCTION public.qs_guard_public_slug_immutable()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.public_slug IS NOT NULL THEN
      RAISE EXCEPTION 'public_slug is allocated after vendor profile creation'
        USING ERRCODE = '42501';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.public_slug IS DISTINCT FROM OLD.public_slug
     AND (
       pg_catalog.current_setting('qs.public_slug_write', true)
         IS DISTINCT FROM auth.uid()::text
       OR NEW.id IS DISTINCT FROM auth.uid()
     ) THEN
    RAISE EXCEPTION 'public_slug is managed by QuickShop and cannot be changed directly'
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.qs_guard_public_slug_immutable()
  FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS profiles_guard_public_slug_immutable ON public.profiles;
CREATE TRIGGER profiles_guard_public_slug_immutable
  BEFORE INSERT OR UPDATE OF public_slug ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.qs_guard_public_slug_immutable();

-- A single transaction-level allocator lock makes collision selection atomic,
-- including cross-base collisions such as "shop" and "shop2".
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

  SELECT
    p.public_slug,
    COALESCE(
      NULLIF(pg_catalog.btrim(p.business_name), ''),
      NULLIF(pg_catalog.btrim(p.name), ''),
      'store'
    )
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

  -- Check UUID shape before stripping long digit groups; otherwise the
  -- phone-number sanitizer would partially erase a UUID and hide its shape.
  IF v_base ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}

  IF v_base = ANY (ARRAY[
    'api', 'market', 'search', 'admin', 'r', 'store', 'login', 'signup',
    'account', 'settings', 'dashboard', 'referral', 'activate', 'auth',
    'terms', 'privacy', 'support', 'help', 'about', 'contact', 'pricing',
    'verify', 'reset', 'forgot-password'
  ]) THEN
    v_base := v_base || '-shop';
  END IF;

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

  -- Consume the write marker immediately; it must not authorize a second
  -- public_slug mutation later in the same transaction.
  PERFORM pg_catalog.set_config('qs.public_slug_write', '', true);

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

REVOKE ALL ON FUNCTION public.qs_get_or_create_public_slug()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qs_get_or_create_public_slug()
  TO authenticated;

-- The view is security_invoker, so grant only the new public identity
-- column on profiles; do not widen SELECT to phone, email or vendor-private data.
GRANT SELECT (public_slug) ON TABLE public.profiles TO anon, authenticated;

-- Append public_slug while preserving the existing security_invoker boundary
-- and all pre-existing columns/grants on the public profile projection.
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

-- Clean paths resolve only against public_slug. The old qs_get_store RPC is
-- deliberately untouched so UUID and legacy ?store= links retain their exact
-- historical lookup semantics.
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
GRANT EXECUTE ON FUNCTION public.qs_get_public_store(text)
  TO anon, authenticated;
 THEN
    v_base := 'store';
  ELSE
    -- Remove phone-like digit runs after punctuation has become hyphens.
    v_base := pg_catalog.regexp_replace(
      v_base, '(^|-)[0-9]{7,15}($|-)', '-', 'g'
    );
  END IF;

  v_base := pg_catalog.regexp_replace(v_base, '-+', '-', 'g');
  v_base := pg_catalog.btrim(v_base, '-');
  v_base := pg_catalog.left(v_base, 40);
  v_base := pg_catalog.rtrim(v_base, '-');

  IF v_base = '' THEN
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

  -- Consume the write marker immediately; it must not authorize a second
  -- public_slug mutation later in the same transaction.
  PERFORM pg_catalog.set_config('qs.public_slug_write', '', true);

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

REVOKE ALL ON FUNCTION public.qs_get_or_create_public_slug()
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.qs_get_or_create_public_slug()
  TO authenticated;

-- The view is security_invoker, so grant only the new public identity
-- column on profiles; do not widen SELECT to phone, email or vendor-private data.
GRANT SELECT (public_slug) ON TABLE public.profiles TO anon, authenticated;

-- Append public_slug while preserving the existing security_invoker boundary
-- and all pre-existing columns/grants on the public profile projection.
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

-- Clean paths resolve only against public_slug. The old qs_get_store RPC is
-- deliberately untouched so UUID and legacy ?store= links retain their exact
-- historical lookup semantics.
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
GRANT EXECUTE ON FUNCTION public.qs_get_public_store(text)
  TO anon, authenticated;
