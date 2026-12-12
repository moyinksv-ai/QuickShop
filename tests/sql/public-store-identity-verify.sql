\set ON_ERROR_STOP on

INSERT INTO public.profiles
  (id, business_name, name, slug, phone_number, is_active, is_founder)
VALUES
  ('00000000-0000-4000-8000-000000000001', 'Shop 08012345678', 'Owner One', 'legacy-shop', '08012345678', true, false),
  ('00000000-0000-4000-8000-000000000002', 'Shop 08012345678', 'Owner Two', NULL, '08012345678', true, false),
  ('00000000-0000-4000-8000-000000000003', 'market', 'Owner Three', NULL, NULL, true, false),
  ('550e8400-e29b-41d4-a716-446655440000', '550e8400-e29b-41d4-a716-446655440000', 'Owner Four', NULL, NULL, true, false),
  ('00000000-0000-4000-8000-000000000005', 'shared', 'Owner Five', NULL, NULL, true, false),
  ('00000000-0000-4000-8000-000000000006', 'Old Alias Owner', 'Owner Six', 'shared', NULL, true, false),
  ('00000000-0000-4000-8000-000000000010', 'Moyinks Vybez', 'Owner Ten', NULL, NULL, true, false);

DO $$
DECLARE
  v_slug text;
  v_public_id uuid;
  v_legacy_id uuid;
  v_legacy_slug text;
BEGIN
  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000001', true);
  v_slug := public.qs_get_or_create_public_slug();
  IF v_slug <> 'shop' THEN RAISE EXCEPTION 'phone digits were not removed: %', v_slug; END IF;
  IF public.qs_get_or_create_public_slug() <> 'shop' THEN
    RAISE EXCEPTION 'allocator is not idempotent';
  END IF;

  UPDATE public.profiles SET business_name = 'Renamed Shop' 
  WHERE id = '00000000-0000-4000-8000-000000000001';
  SELECT public_slug, slug INTO v_slug, v_legacy_slug
  FROM public.profiles
  WHERE id = '00000000-0000-4000-8000-000000000001';
  IF v_slug <> 'shop' OR v_legacy_slug <> 'legacy-shop' THEN
    RAISE EXCEPTION 'rename changed a stable identity or legacy alias';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000002', true);
  IF public.qs_get_or_create_public_slug() <> 'shop2' THEN
    RAISE EXCEPTION 'duplicate business name did not receive numeric suffix 2';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000003', true);
  IF public.qs_get_or_create_public_slug() <> 'marketshop' THEN
    RAISE EXCEPTION 'reserved route name was not protected';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '550e8400-e29b-41d4-a716-446655440000', true);
  IF public.qs_get_or_create_public_slug() <> 'store-shop' THEN
    RAISE EXCEPTION 'UUID-shaped business name was not replaced with a safe slug';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000010', true);
  IF public.qs_get_or_create_public_slug() <> 'moyinksvybez' THEN
    RAISE EXCEPTION 'business-name words were not concatenated';
  END IF;

  PERFORM set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000005', true);
  IF public.qs_get_or_create_public_slug() <> 'shared' THEN
    RAISE EXCEPTION 'public slug should be independently allocated from legacy slug values';
  END IF;

  SELECT id INTO v_public_id
  FROM public.qs_get_public_store('shared');
  SELECT id INTO v_legacy_id
  FROM public.qs_get_store('shared');
  IF v_public_id <> '00000000-0000-4000-8000-000000000005' THEN
    RAISE EXCEPTION 'clean public resolver did not select the public_slug owner';
  END IF;
  IF v_legacy_id <> '00000000-0000-4000-8000-000000000006' THEN
    RAISE EXCEPTION 'legacy resolver no longer selects the legacy slug owner';
  END IF;

  -- The allocator must consume its one-use marker. A later direct update in
  -- this same transaction must still be rejected.
  BEGIN
    UPDATE public.profiles
    SET public_slug = 'hijacked'
    WHERE id = '00000000-0000-4000-8000-000000000005';
    RAISE EXCEPTION 'direct public_slug update unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  IF NOT has_column_privilege('anon', 'public.profiles', 'public_slug', 'SELECT') THEN
    RAISE EXCEPTION 'anon cannot read the public identity column';
  END IF;
  IF has_column_privilege('anon', 'public.profiles', 'phone_number', 'SELECT') THEN
    RAISE EXCEPTION 'phone_number became publicly readable';
  END IF;
  IF has_function_privilege('anon', 'public.qs_get_or_create_public_slug()', 'EXECUTE') THEN
    RAISE EXCEPTION 'anon can execute the authenticated slug allocator';
  END IF;
END
$$;

-- Direct client updates must not overwrite a public identity or clear a legacy
-- alias, including requests from an older app version.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000005', false);
DO $$
BEGIN
  BEGIN
    UPDATE public.profiles
    SET public_slug = 'hijacked-auth'
    WHERE id = '00000000-0000-4000-8000-000000000005';
    RAISE EXCEPTION 'authenticated public_slug update unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;

  -- An older installed app may still submit slug = NULL while changing
  -- business_name. The trigger must preserve the alias without aborting the
  -- profile update.
  UPDATE public.profiles
  SET business_name = 'Updated by stale client', slug = NULL
  WHERE id = '00000000-0000-4000-8000-000000000001';

  IF NOT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = '00000000-0000-4000-8000-000000000001'
      AND business_name = 'Updated by stale client'
      AND slug = 'legacy-shop'
  ) THEN
    RAISE EXCEPTION 'stale-client profile update did not preserve legacy alias';
  END IF;
END
$$;
RESET ROLE;

-- The invoker view and clean resolver must work for anon using only the new
-- public_slug column grant and the existing public profile projection.
SET ROLE anon;
DO $$
DECLARE
  v_id uuid;
BEGIN
  SELECT id INTO v_id FROM public.public_catalog_profiles WHERE public_slug = 'shared';
  IF v_id <> '00000000-0000-4000-8000-000000000005' THEN
    RAISE EXCEPTION 'anon cannot resolve public_slug through the public profile view';
  END IF;

  SELECT id INTO v_id FROM public.qs_get_public_store('shared');
  IF v_id <> '00000000-0000-4000-8000-000000000005' THEN
    RAISE EXCEPTION 'anon cannot call the clean public store resolver';
  END IF;

  BEGIN
    PERFORM phone_number FROM public.profiles LIMIT 1;
    RAISE EXCEPTION 'anon unexpectedly read phone_number';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
RESET ROLE;

-- A direct INSERT cannot claim a public slug either.
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000000007', false);
DO $$
BEGIN
  BEGIN
    INSERT INTO public.profiles (id, business_name, public_slug)
    VALUES ('00000000-0000-4000-8000-000000000007', 'Manual Claim', 'manual-claim');
    RAISE EXCEPTION 'direct public_slug insert unexpectedly succeeded';
  EXCEPTION WHEN insufficient_privilege THEN
    NULL;
  END;
END
$$;
RESET ROLE;

SELECT 'public store identity migration checks passed' AS result;
