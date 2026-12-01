BEGIN;

GRANT SELECT (updated_at)
ON TABLE public.products
TO anon;

CREATE OR REPLACE VIEW public.public_catalog_products
WITH (security_invoker = true)
AS
SELECT
  id,
  user_id,
  name,
  price,
  qty,
  category,
  image_url,
  image_url2,
  icon,
  description,
  updated_at
FROM public.products
WHERE qty > 0;

COMMIT;
