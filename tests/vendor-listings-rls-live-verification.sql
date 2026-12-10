-- Read-only behavioural verification for the vendor-listing RLS migration.
-- Run as the Supabase SQL Editor/project owner AFTER applying the migration.
-- Every role simulation runs in a READ ONLY transaction and is rolled back.
-- The script selects an existing ineligible vendor with listings; it does not
-- create or modify vendor, product, or listing records.

BEGIN READ ONLY;

DO $$
DECLARE
  v_vendor_id uuid;
  v_orphan_vendor_id uuid;
BEGIN
  SELECT vl.vendor_id
    INTO v_vendor_id
  FROM public.qs_vendor_listings AS vl
  JOIN public.profiles AS vendor ON vendor.id = vl.vendor_id
  WHERE vendor.is_active IS DISTINCT FROM TRUE
     OR NOT (
       vendor.is_founder IS TRUE
       OR vendor.subscription_expires IS NULL
       OR vendor.subscription_expires >= now()
     )
  LIMIT 1;

  IF v_vendor_id IS NOT NULL THEN
    PERFORM set_config('qs_test.ineligible_vendor_id', v_vendor_id::text, true);
  END IF;

  SELECT vl.vendor_id
    INTO v_orphan_vendor_id
  FROM public.qs_vendor_listings AS vl
  LEFT JOIN public.profiles AS vendor ON vendor.id = vl.vendor_id
  WHERE vendor.id IS NULL
  LIMIT 1;

  IF v_orphan_vendor_id IS NOT NULL THEN
    PERFORM set_config('qs_test.orphan_vendor_id', v_orphan_vendor_id::text, true);
  END IF;
END
$$;

-- Anonymous callers must not see rows for an inactive, expired or orphaned vendor.
SET LOCAL ROLE anon;
SELECT set_config('request.jwt.claims', '{"role":"anon"}', true);

DO $$
DECLARE
  v_vendor_id text := current_setting('qs_test.ineligible_vendor_id', true);
  v_orphan_vendor_id text := current_setting('qs_test.orphan_vendor_id', true);
  v_visible bigint;
  v_market_offers bigint;
BEGIN
  IF v_vendor_id IS NOT NULL AND v_vendor_id <> '' THEN
    SELECT count(*) INTO v_visible
    FROM public.qs_vendor_listings
    WHERE vendor_id = v_vendor_id::uuid;

    IF v_visible <> 0 THEN
      RAISE EXCEPTION 'Anonymous listing read exposed % rows for inactive/expired vendor %',
        v_visible, v_vendor_id;
    END IF;
  END IF;

  IF v_orphan_vendor_id IS NOT NULL AND v_orphan_vendor_id <> '' THEN
    SELECT count(*) INTO v_visible
    FROM public.qs_vendor_listings
    WHERE vendor_id = v_orphan_vendor_id::uuid;

    IF v_visible <> 0 THEN
      RAISE EXCEPTION 'Anonymous listing read exposed % orphan rows for vendor %',
        v_visible, v_orphan_vendor_id;
    END IF;
  END IF;

  SELECT count(*) INTO v_visible FROM public.qs_vendor_listings;
  IF v_visible = 0 THEN
    RAISE EXCEPTION 'Anonymous listing read returned no eligible rows; check marketplace access';
  END IF;

  SELECT count(*) INTO v_market_offers FROM public.qs_market_offers_v2;
  IF v_market_offers = 0 THEN
    RAISE EXCEPTION 'Marketplace offers view returned no rows to anon; check security-invoker dependencies';
  END IF;
END
$$;

-- Authenticated non-owners still see only eligible public rows; the existing
-- owner ALL policy additionally permits an authenticated vendor to read their
-- own listings even if the vendor is inactive/expired.
RESET ROLE;
SET LOCAL ROLE authenticated;

-- A signed-in non-owner must not bypass the public eligibility boundary.
SELECT set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-000000000000', true);
SELECT set_config(
  'request.jwt.claims',
  '{"role":"authenticated","sub":"00000000-0000-0000-0000-000000000000"}',
  true
);

DO $$
DECLARE
  v_vendor_id text := current_setting('qs_test.ineligible_vendor_id', true);
  v_visible bigint;
BEGIN
  IF v_vendor_id IS NOT NULL AND v_vendor_id <> '' THEN
    SELECT count(*) INTO v_visible
    FROM public.qs_vendor_listings
    WHERE vendor_id = v_vendor_id::uuid;

    IF v_visible <> 0 THEN
      RAISE EXCEPTION 'Authenticated non-owner read exposed % ineligible listing rows', v_visible;
    END IF;
  END IF;
END
$$;

-- The actual owner must still be able to read their own inactive/expired rows.
SELECT set_config(
  'request.jwt.claim.sub',
  coalesce(current_setting('qs_test.ineligible_vendor_id', true), ''),
  true
);
SELECT set_config(
  'request.jwt.claims',
  jsonb_build_object(
    'role', 'authenticated',
    'sub', coalesce(current_setting('qs_test.ineligible_vendor_id', true), '')
  )::text,
  true
);

DO $$
DECLARE
  v_vendor_id text := current_setting('qs_test.ineligible_vendor_id', true);
  v_visible bigint;
BEGIN
  IF v_vendor_id IS NOT NULL AND v_vendor_id <> '' THEN
    SELECT count(*) INTO v_visible
    FROM public.qs_vendor_listings
    WHERE vendor_id = v_vendor_id::uuid;

    IF v_visible = 0 THEN
      RAISE EXCEPTION 'Authenticated vendor lost access to their own inactive/expired listings';
    END IF;
  END IF;
END
$$;

ROLLBACK;
