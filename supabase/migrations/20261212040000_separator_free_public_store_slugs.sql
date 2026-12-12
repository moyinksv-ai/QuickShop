-- Enforce separator-free public store identities.
-- Existing legacy profiles.slug aliases and the public-store resolver remain untouched.

-- The sole pre-existing clean slug is the owner's explicitly disposable test
-- account. Clear it through the same one-use guard marker used by the allocator.
-- The predicate makes this a no-op if the row/value has already changed.
DO $reset_test_slug$
BEGIN
  PERFORM pg_catalog.set_config(
    'request.jwt.claim.sub',
    'ab1d8119-bdc3-4948-9339-bcf706331fa1',
    true
  );
  PERFORM pg_catalog.set_config(
    'qs.public_slug_write',
    'ab1d8119-bdc3-4948-9339-bcf706331fa1',
    true
  );
  UPDATE public.profiles
  SET public_slug = NULL
  WHERE id = 'ab1d8119-bdc3-4948-9339-bcf706331fa1'
    AND public_slug = 'moyinks-vybez';
  PERFORM pg_catalog.set_config('qs.public_slug_write', '', true);
  PERFORM pg_catalog.set_config('request.jwt.claim.sub', '', true);
END
$reset_test_slug$;

ALTER TABLE public.profiles
  DROP CONSTRAINT IF EXISTS profiles_public_slug_format;

ALTER TABLE public.profiles
  ADD CONSTRAINT profiles_public_slug_format
  CHECK (
    public_slug IS NULL
    OR (
      pg_catalog.char_length(public_slug) BETWEEN 1 AND 60
      AND public_slug ~ '^[a-z0-9]+$'
    )
  );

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

  -- Detect UUID-shaped names before removing punctuation.
  IF v_name ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' THEN
    v_base := 'store';
  ELSE
    -- Remove phone-like digit runs, then concatenate all remaining alphanumerics.
    v_base := pg_catalog.lower(
      pg_catalog.regexp_replace(v_name, '[^a-zA-Z0-9]+', '', 'g')
    );
    v_base := pg_catalog.regexp_replace(v_base, '[0-9]{7,}', '', 'g');
  END IF;

  v_base := pg_catalog.left(v_base, 40);
  IF v_base = '' THEN
    v_base := 'store';
  END IF;

  IF v_base = ANY (ARRAY[
    'api', 'market', 'search', 'admin', 'r', 'store', 'login', 'signup',
    'account', 'settings', 'dashboard', 'referral', 'activate', 'auth',
    'terms', 'privacy', 'support', 'help', 'about', 'contact', 'pricing',
    'verify', 'reset', 'forgotpassword'
  ]) THEN
    v_base := v_base || 'shop';
  END IF;

  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('quickshop-public-slug-allocator', 0)
  );

  v_candidate := v_base;
  WHILE EXISTS (
    SELECT 1 FROM public.profiles AS p WHERE p.public_slug = v_candidate
  ) LOOP
    v_candidate :=
      pg_catalog.left(v_base, 60 - pg_catalog.char_length(v_suffix::text))
      || v_suffix::text;
    v_suffix := v_suffix + 1;
  END LOOP;

  PERFORM pg_catalog.set_config('qs.public_slug_write', v_user_id::text, true);
  UPDATE public.profiles
  SET public_slug = v_candidate
  WHERE id = v_user_id AND public_slug IS NULL;
  PERFORM pg_catalog.set_config('qs.public_slug_write', '', true);

  SELECT p.public_slug INTO v_existing
  FROM public.profiles AS p
  WHERE p.id = v_user_id;

  IF v_existing IS NULL THEN
    RAISE EXCEPTION 'Could not allocate public store URL';
  END IF;
  RETURN v_existing;
END;
$function$;
