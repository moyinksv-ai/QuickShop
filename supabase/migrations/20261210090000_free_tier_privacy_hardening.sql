-- Free-tier security hardening: close direct vendor phone reads and bucket-wide
-- object enumeration without breaking public image URLs or owner uploads.
--
-- The vendor storefront intentionally obtains an eligible vendor's WhatsApp
-- number through public.get_vendor_phone(uuid), a SECURITY DEFINER RPC with an
-- active/entitlement predicate. Keep that RPC and vendor self-service writes.
-- get_my_profile() is also SECURITY DEFINER and remains the vendor's own profile
-- read path; it is not affected by this column-level SELECT revoke.
--
-- Public user_images URLs remain downloadable because public-bucket downloads
-- bypass storage.objects SELECT policies. Removing the bucket-wide SELECT
-- policy only prevents listing/enumerating every object's metadata. The
-- existing owner-folder SELECT policy is preserved for vendor file operations.

REVOKE SELECT (phone_number)
ON TABLE public.profiles
FROM authenticated;

DROP POLICY IF EXISTS user_images_public_select
ON storage.objects;

-- The legacy opaque-token catalog route still exists in catalog.js. The table
-- is currently empty, and the active share-products Edge Function builds UUID-
-- based URLs without depending on it. Preserve the legacy token route through
-- a narrow resolver RPC; do not expose the token table to anonymous SELECT.
DROP POLICY IF EXISTS share_links_anon_read
ON public.share_links;

-- Preserve the legacy opaque-token storefront route without exposing the
-- underlying token table. The caller must possess the exact token; only the
-- associated store UUID and expiry are returned, and expired links stay hidden.
CREATE OR REPLACE FUNCTION public.resolve_share_link(p_token text)
RETURNS TABLE(store_id uuid, expires_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $function$
  SELECT link.store_id, link.expires_at
  FROM public.share_links AS link
  WHERE p_token IS NOT NULL
    AND p_token <> ''
    AND link.token = p_token
    AND (link.expires_at IS NULL OR link.expires_at > pg_catalog.now())
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.resolve_share_link(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.resolve_share_link(text) TO anon, authenticated;

REVOKE ALL PRIVILEGES
ON TABLE public.share_links
FROM anon;

-- These are vendor-owned or server-only records, not anonymous API resources.
-- Their RLS policies already deny anon rows; removing anon grants also removes
-- their unnecessary GraphQL table/mutation surface. Authenticated owner access
-- is retained on each table below.
REVOKE ALL PRIVILEGES
ON TABLE
  public.audit_logs,
  public.categories,
  public.notes,
  public.payout_requests,
  public.profile,
  public.referrals,
  public.sales
FROM anon;

-- Share-link request rate-limit records are written/read only by the
-- share-products Edge Function using service_role. RLS is FORCE enabled and
-- there are no anon/authenticated policies, so remove their unused API grants.
REVOKE ALL PRIVILEGES
ON TABLE public.share_link_requests
FROM anon, authenticated;

COMMENT ON POLICY "Users can view own images" ON storage.objects IS
  'Users may list/read metadata only for objects in their own user_images folder. Public image URLs remain downloadable through the public bucket URL.';
