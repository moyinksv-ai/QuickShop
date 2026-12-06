'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261206183000_marketplace_require_product_images.sql'),
  'utf8'
);

test('marketplace offers require stock and at least one non-empty image', () => {
  const start = migration.indexOf('CREATE OR REPLACE VIEW public.qs_market_offers_v2');
  const end = migration.indexOf('CREATE OR REPLACE VIEW public.qs_market_product_category_membership_v2');
  assert.ok(start >= 0 && end > start);
  const view = migration.slice(start, end);
  assert.match(view, /WHERE p\.qty > 0/);
  assert.match(view, /NULLIF\(btrim\(p\.image_url\), ''\) IS NOT NULL/);
  assert.match(view, /NULLIF\(btrim\(p\.image_url2\), ''\) IS NOT NULL/);
  assert.match(view, /OR/);
  assert.match(view, /WITH \(security_invoker = true\)/);
});

test('marketplace category membership excludes products without either image', () => {
  const start = migration.indexOf('CREATE OR REPLACE VIEW public.qs_market_product_category_membership_v2');
  assert.ok(start >= 0);
  const view = migration.slice(start);
  assert.match(view, /WHERE p\.qty > 0/);
  assert.match(view, /NULLIF\(btrim\(p\.image_url\), ''\) IS NOT NULL/);
  assert.match(view, /NULLIF\(btrim\(p\.image_url2\), ''\) IS NOT NULL/);
  assert.match(view, /WITH \(security_invoker = true\)/);
});

test('storefront catalogue eligibility is deliberately not changed', () => {
  assert.doesNotMatch(migration, /CREATE OR REPLACE VIEW public\.public_catalog_products/);
  assert.doesNotMatch(migration, /CREATE OR REPLACE VIEW public\.products/);
});
