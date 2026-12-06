-- Keep the public product projection aligned with the storefront activation gate.
-- qs_get_store already hides products from inactive/expired vendors, but this
-- directly readable projection previously exposed every in-stock product row.
-- Preserve the existing projection columns and security-invoker semantics.

CREATE OR REPLACE VIEW public.public_catalog_products
WITH (security_invoker = true)
AS
SELECT
  p.id,
  p.user_id,
  p.name,
  p.price,
  p.qty,
  p.category,
  p.image_url,
  p.image_url2,
  p.icon,
  p.description,
  p.updated_at
FROM public.products AS p
JOIN public.profiles AS vendor
  ON vendor.id = p.user_id
WHERE p.qty > 0
  AND vendor.is_active IS TRUE
  AND (
    vendor.is_founder IS TRUE
    OR vendor.subscription_expires IS NULL
    OR vendor.subscription_expires >= now()
  );

COMMENT ON VIEW public.public_catalog_products IS
  'Public in-stock products for active, unexpired or founder vendors only. Mirrors qs_get_store activation eligibility.';
