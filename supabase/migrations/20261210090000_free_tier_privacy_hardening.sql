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

-- share_links is an unused legacy table: it is empty, and the active
-- share-products Edge Function explicitly builds UUID-based catalog URLs
-- without depending on this table. Keep authenticated owner reads, but remove
-- anonymous access to link tokens and store identifiers.
DROP POLICY IF EXISTS share_links_anon_read
ON public.share_links;

REVOKE SELECT
ON TABLE public.share_links
FROM anon;

COMMENT ON POLICY "Users can view own images" ON storage.objects IS
  'Authenticated users may list/read metadata only for objects in their own user_images folder. Public image URLs remain downloadable through the public bucket URL.';
