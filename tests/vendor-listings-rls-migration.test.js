'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261210065029_restrict_public_vendor_listing_reads.sql'),
  'utf8'
);
const verification = fs.readFileSync(
  path.join(root, 'tests/vendor-listings-rls-live-verification.sql'),
  'utf8'
);

test('public listing SELECT is gated by the same vendor activation and expiry rules as the marketplace', () => {
  assert.match(migration, /DROP POLICY IF EXISTS qs_listings_read_all/);
  assert.match(migration, /CREATE POLICY qs_listings_read_eligible[\s\S]*?FOR SELECT[\s\S]*?TO anon, authenticated/);
  assert.match(migration, /vendor\.id = qs_vendor_listings\.vendor_id/);
  assert.match(migration, /vendor\.is_active IS TRUE/);
  assert.match(migration, /vendor\.is_founder IS TRUE/);
  assert.match(migration, /vendor\.subscription_expires IS NULL/);
  assert.match(migration, /vendor\.subscription_expires >= now\(\)/);
});

test('vendor-owned ALL policy and table grants are deliberately preserved', () => {
  assert.doesNotMatch(migration, /DROP POLICY[^;]*qs_listings_write_own/i);
  assert.doesNotMatch(migration, /REVOKE\s+(ALL|SELECT|INSERT|UPDATE|DELETE)[\s\S]*?qs_vendor_listings/i);
  assert.match(migration, /qs_listings_write_own/);
  assert.match(migration, /canonical\.js image_url updates/);
});

test('live verification exercises anonymous filtering and expired-owner access without writes', () => {
  assert.match(verification, /BEGIN READ ONLY/);
  assert.match(verification, /SET LOCAL ROLE anon/);
  assert.match(verification, /SET LOCAL ROLE authenticated/);
  assert.match(verification, /Authenticated non-owner read exposed/);
  assert.match(verification, /Authenticated vendor lost access to their own/);
  assert.match(verification, /qs_vendor_listings/);
  assert.match(verification, /qs_test\.ineligible_vendor_id/);
  assert.match(verification, /ROLLBACK/);
  assert.doesNotMatch(verification, /\b(INSERT INTO|UPDATE\s+public\.|DELETE FROM|TRUNCATE)\b/i);
});

test('the public marketplace projection and storefront product projection are not redefined', () => {
  assert.doesNotMatch(migration, /CREATE OR REPLACE VIEW/);
  assert.doesNotMatch(migration, /public_catalog_products/);
});
