-- Marketplace-only image eligibility.
-- Storefront catalogues intentionally remain stock-based and continue to show
-- products without images. Only marketplace offer/category projections require
-- at least one non-empty product image URL.
--
-- Preserve the existing projection columns, security_invoker view option,
-- ownership, and grants by using CREATE OR REPLACE VIEW.

CREATE OR REPLACE VIEW public.qs_market_offers_v2
WITH (security_invoker = true)
AS
WITH ranked AS (
  SELECT
    vl.canonical_id,
    cp.slug AS canonical_slug,
    cp.display_name AS canonical_display_name,
    cp.category AS canonical_category,
    p.id AS product_id,
    p.user_id AS vendor_id,
    ev.storefront_name,
    ev.slug AS storefront_slug,
    ev.avatar_url AS storefront_avatar_url,
    ev.location AS storefront_location,
    ev.delivery_available,
    p.name AS product_name,
    p.price,
    p.qty,
    p.category,
    p.image_url,
    p.image_url2,
    p.icon,
    p.description,
    vl.updated_at AS offer_updated_at,
    ev.tagline AS storefront_tagline,
    row_number() OVER (
      PARTITION BY vl.canonical_id, p.user_id
      ORDER BY p.price, vl.updated_at DESC, p.id
    ) AS rn
  FROM public.qs_vendor_listings AS vl
  JOIN public.qs_canonical_products AS cp
    ON cp.id = vl.canonical_id
  JOIN public.products AS p
    ON p.id = vl.local_product_id
   AND p.user_id = vl.vendor_id
  JOIN public.qs_market_eligible_vendors_v2 AS ev
    ON ev.id = p.user_id
  WHERE p.qty > 0
    AND (
      NULLIF(btrim(p.image_url), '') IS NOT NULL
      OR NULLIF(btrim(p.image_url2), '') IS NOT NULL
    )
)
SELECT
  canonical_id,
  canonical_slug,
  canonical_display_name,
  canonical_category,
  product_id,
  vendor_id,
  storefront_name,
  storefront_slug,
  storefront_avatar_url,
  storefront_location,
  delivery_available,
  product_name,
  price,
  qty,
  category,
  image_url,
  image_url2,
  icon,
  description,
  offer_updated_at,
  storefront_tagline
FROM ranked
WHERE rn = 1;

CREATE OR REPLACE VIEW public.qs_market_product_category_membership_v2
WITH (security_invoker = true)
AS
SELECT
  vl.canonical_id,
  p.id AS product_id,
  p.user_id AS vendor_id,
  a.category_key AS market_category,
  'product_category'::text AS classification_source
FROM public.qs_vendor_listings AS vl
JOIN public.products AS p
  ON p.id = vl.local_product_id
 AND p.user_id = vl.vendor_id
JOIN public.qs_market_eligible_vendors_v2 AS ev
  ON ev.id = p.user_id
JOIN public.qs_market_category_aliases_v2 AS a
  ON a.alias_normalized = public.qs_normalize_name(coalesce(p.category, ''))
WHERE p.qty > 0
  AND (
    NULLIF(btrim(p.image_url), '') IS NOT NULL
    OR NULLIF(btrim(p.image_url2), '') IS NOT NULL
  );
