-- Restrict direct public reads of vendor listings to the same active-vendor
-- entitlement boundary used by the marketplace views.
--
-- qs_market_offers_v2 and its dependent category view use security_invoker=true,
-- so anon/authenticated callers still need SELECT on qs_vendor_listings. Do not
-- revoke that grant: replace the blanket RLS read policy instead.
--
-- Keep qs_listings_write_own unchanged. Its ALL policy is the authenticated
-- vendor's owner path for canonical.js image_url updates and own-row recovery,
-- including when the vendor is inactive/expired. Product sync itself uses the
-- authenticated SECURITY DEFINER upsert RPC and is not changed here.

DROP POLICY IF EXISTS qs_listings_read_all ON public.qs_vendor_listings;

CREATE POLICY qs_listings_read_eligible
ON public.qs_vendor_listings
FOR SELECT
TO anon, authenticated
USING (
  EXISTS (
    SELECT 1
    FROM public.profiles AS vendor
    WHERE vendor.id = qs_vendor_listings.vendor_id
      AND vendor.is_active IS TRUE
      AND (
        vendor.is_founder IS TRUE
        OR vendor.subscription_expires IS NULL
        OR vendor.subscription_expires >= now()
      )
  )
);

COMMENT ON POLICY qs_listings_read_eligible ON public.qs_vendor_listings IS
  'Public marketplace listing reads are limited to active, founder or unexpired vendors. Authenticated owners retain own-row access through qs_listings_write_own.';
