-- Read-only behavioural checks for free-tier privacy hardening.
-- Run after applying the migration. Every role simulation is read-only and
-- rolled back; no customer, vendor, referral, or storage rows are modified.

BEGIN READ ONLY;

DO $$
BEGIN
  IF has_column_privilege('anon', 'public.profiles', 'phone_number', 'SELECT') THEN
    RAISE EXCEPTION 'Anonymous role can SELECT profiles.phone_number';
  END IF;

  IF has_column_privilege('authenticated', 'public.profiles', 'phone_number', 'SELECT') THEN
    RAISE EXCEPTION 'Authenticated role can SELECT profiles.phone_number directly';
  END IF;

  IF NOT has_column_privilege('authenticated', 'public.profiles', 'phone_number', 'UPDATE') THEN
    RAISE EXCEPTION 'Vendor lost ability to update their own phone_number';
  END IF;

  IF NOT has_function_privilege('anon', 'public.get_vendor_phone(uuid)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Public storefront phone RPC execute grant was removed';
  END IF;

  IF NOT has_function_privilege('authenticated', 'public.get_my_profile()', 'EXECUTE') THEN
    RAISE EXCEPTION 'Vendor own-profile RPC execute grant was removed';
  END IF;

  IF has_table_privilege('anon', 'public.share_links', 'SELECT')
     OR has_table_privilege('anon', 'public.share_links', 'INSERT')
     OR has_table_privilege('anon', 'public.share_links', 'UPDATE')
     OR has_table_privilege('anon', 'public.share_links', 'DELETE') THEN
    RAISE EXCEPTION 'Anonymous role retains direct legacy share_links table privileges';
  END IF;

  IF NOT has_table_privilege('authenticated', 'public.share_links', 'SELECT') THEN
    RAISE EXCEPTION 'Authenticated owner read grant for legacy share_links was removed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM (VALUES
      ('audit_logs'),
      ('categories'),
      ('notes'),
      ('payout_requests'),
      ('profile'),
      ('referrals'),
      ('sales')
    ) AS private_table(table_name)
    WHERE has_table_privilege('anon', format('public.%I', table_name), 'SELECT')
       OR has_table_privilege('anon', format('public.%I', table_name), 'INSERT')
       OR has_table_privilege('anon', format('public.%I', table_name), 'UPDATE')
       OR has_table_privilege('anon', format('public.%I', table_name), 'DELETE')
  ) THEN
    RAISE EXCEPTION 'Anonymous role retains grants on vendor-private GraphQL tables';
  END IF;

  IF has_table_privilege('anon', 'public.share_link_requests', 'SELECT')
     OR has_table_privilege('authenticated', 'public.share_link_requests', 'SELECT') THEN
    RAISE EXCEPTION 'Share-link rate-limit records remain directly visible to API roles';
  END IF;

  IF NOT has_table_privilege('service_role', 'public.share_link_requests', 'INSERT')
     OR NOT has_table_privilege('service_role', 'public.share_link_requests', 'SELECT') THEN
    RAISE EXCEPTION 'share-products Edge Function lost service_role rate-limit access';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'share_links'
      AND policyname = 'share_links_owner_read'
      AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'Authenticated owner-only share_links policy was removed';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'share_links'
      AND policyname = 'share_links_anon_read'
  ) THEN
    RAISE EXCEPTION 'Anonymous share_links read policy still exists';
  END IF;

  IF NOT has_function_privilege('anon', 'public.resolve_share_link(text)', 'EXECUTE') THEN
    RAISE EXCEPTION 'Anonymous catalog token resolver execute grant is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc
    WHERE oid = 'public.resolve_share_link(text)'::regprocedure
      AND prosecdef IS TRUE
      AND prosrc LIKE '%link.token = p_token%'
      AND prosrc LIKE '%link.expires_at > pg_catalog.now()%'
  ) THEN
    RAISE EXCEPTION 'Catalog token resolver no longer enforces exact token and expiry checks';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'user_images_public_select'
  ) THEN
    RAISE EXCEPTION 'Bucket-wide public image enumeration policy still exists';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_policies
    WHERE schemaname = 'storage'
      AND tablename = 'objects'
      AND policyname = 'Users can view own images'
      AND cmd = 'SELECT'
  ) THEN
    RAISE EXCEPTION 'Owner-folder image metadata access policy was removed';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM storage.buckets
    WHERE id = 'user_images' AND public IS TRUE
  ) THEN
    RAISE EXCEPTION 'user_images public bucket setting changed; public image URLs may break';
  END IF;

  IF to_regprocedure('public.resolve_referral_code(text)') IS NULL THEN
    RAISE EXCEPTION 'Referral-code resolver is missing';
  END IF;

  IF has_table_privilege('anon', 'private.referral_codes', 'SELECT')
     OR has_table_privilege('authenticated', 'private.referral_codes', 'SELECT') THEN
    RAISE EXCEPTION 'Referral-code backing table is directly readable by an API role';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM pg_proc
    WHERE oid = 'public.resolve_referral_code(text)'::regprocedure
      AND prosecdef IS TRUE
      AND prorettype = 'uuid'::regtype
      AND prosrc LIKE '%^[0-9a-fA-F]{16}$%'
      AND prosrc LIKE '%limit 1%'
  ) THEN
    RAISE EXCEPTION 'Referral resolver no longer has its constrained UUID-only lookup contract';
  END IF;
END
$$;

-- Role-level checks: phone must not be directly selectable by either API role,
-- and legacy share tokens must not be visible to anonymous callers.
SET LOCAL ROLE anon;
DO $$
BEGIN
  IF has_column_privilege(current_user, 'public.profiles', 'phone_number', 'SELECT') THEN
    RAISE EXCEPTION 'anon role retains direct phone column access';
  END IF;
  IF has_table_privilege(current_user, 'public.share_links', 'SELECT')
     OR has_table_privilege(current_user, 'public.share_links', 'INSERT')
     OR has_table_privilege(current_user, 'public.share_links', 'UPDATE')
     OR has_table_privilege(current_user, 'public.share_links', 'DELETE') THEN
    RAISE EXCEPTION 'anon role retains legacy share token table privileges';
  END IF;
END
$$;

RESET ROLE;
SET LOCAL ROLE authenticated;
DO $$
BEGIN
  IF has_column_privilege(current_user, 'public.profiles', 'phone_number', 'SELECT') THEN
    RAISE EXCEPTION 'authenticated role retains direct phone column access';
  END IF;
END
$$;

ROLLBACK;
