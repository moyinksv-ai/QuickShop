\set ON_ERROR_STOP on

DO $$
BEGIN
  CREATE ROLE anon NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$$;

DO $$
BEGIN
  CREATE ROLE authenticated NOLOGIN;
EXCEPTION WHEN duplicate_object THEN NULL;
END
$$;

CREATE SCHEMA auth;

CREATE OR REPLACE FUNCTION auth.uid()
RETURNS uuid
LANGUAGE sql
STABLE
AS $function$
  SELECT NULLIF(current_setting('request.jwt.claim.sub', true), '')::uuid;
$function$;

GRANT USAGE ON SCHEMA auth TO anon, authenticated;
GRANT EXECUTE ON FUNCTION auth.uid() TO anon, authenticated;
GRANT USAGE ON SCHEMA public TO anon, authenticated;

CREATE TABLE public.profiles (
  id uuid PRIMARY KEY,
  business_name text,
  name text,
  tagline text,
  is_active boolean DEFAULT true,
  avatar_url text,
  slug text UNIQUE,
  location text,
  delivery_available boolean,
  store_sector text,
  is_founder boolean DEFAULT false,
  subscription_expires timestamptz,
  phone_number text
);

CREATE VIEW public.public_catalog_profiles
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
  subscription_expires
FROM public.profiles;

GRANT SELECT (
  id, business_name, name, tagline, is_active, avatar_url, slug, location,
  delivery_available, store_sector, is_founder, subscription_expires
) ON TABLE public.profiles TO anon, authenticated;
GRANT SELECT ON public.public_catalog_profiles TO anon, authenticated;
GRANT UPDATE, INSERT ON TABLE public.profiles TO authenticated;

CREATE OR REPLACE FUNCTION public.qs_get_store(p_slug_or_id text)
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
    p.id,
    p.business_name,
    p.name,
    p.tagline,
    p.is_active,
    p.location,
    p.delivery_available,
    p.avatar_url,
    p.slug,
    '[]'::jsonb
  FROM public.profiles AS p
  WHERE p.id::text = p_slug_or_id
     OR p.slug = p_slug_or_id
  LIMIT 1;
$function$;

GRANT EXECUTE ON FUNCTION public.qs_get_store(text) TO anon, authenticated;
