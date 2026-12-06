-- Preserve profile columns omitted by a partial upsert payload.
-- This is required for email-confirmation onboarding: the signup request has no
-- authenticated session, so profile metadata is applied after verification.
-- A partial profile patch must not erase existing business/profile fields.

CREATE OR REPLACE FUNCTION public.upsert_my_profile(p jsonb)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  INSERT INTO public.profiles (
    id, name, business_name, email, created_at, avatar_url
  )
  VALUES (
    auth.uid(),
    CASE WHEN coalesce(p, '{}'::jsonb) ? 'name' THEN p->>'name' ELSE NULL END,
    CASE WHEN coalesce(p, '{}'::jsonb) ? 'business_name' THEN p->>'business_name' ELSE 'My Store' END,
    CASE WHEN coalesce(p, '{}'::jsonb) ? 'email' THEN p->>'email' ELSE NULL END,
    coalesce(nullif(p->>'created_at', '')::timestamptz, now()),
    CASE WHEN coalesce(p, '{}'::jsonb) ? 'avatar_url' THEN p->>'avatar_url' ELSE NULL END
  )
  ON CONFLICT (id) DO UPDATE SET
    name = CASE WHEN coalesce(p, '{}'::jsonb) ? 'name'
      THEN excluded.name ELSE public.profiles.name END,
    business_name = CASE WHEN coalesce(p, '{}'::jsonb) ? 'business_name'
      THEN excluded.business_name ELSE public.profiles.business_name END,
    email = CASE WHEN coalesce(p, '{}'::jsonb) ? 'email'
      THEN excluded.email ELSE public.profiles.email END,
    created_at = CASE WHEN nullif(p->>'created_at', '') IS NOT NULL
      THEN excluded.created_at ELSE public.profiles.created_at END,
    avatar_url = CASE WHEN coalesce(p, '{}'::jsonb) ? 'avatar_url'
      THEN excluded.avatar_url ELSE public.profiles.avatar_url END;
$function$;
