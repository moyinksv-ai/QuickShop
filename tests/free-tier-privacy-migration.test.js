'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const migration = fs.readFileSync(
  path.join(root, 'supabase/migrations/20261210090000_free_tier_privacy_hardening.sql'),
  'utf8'
);
const verification = fs.readFileSync(
  path.join(root, 'tests/free-tier-privacy-live-verification.sql'),
  'utf8'
);
const catalog = fs.readFileSync(path.join(root, 'catalog.js'), 'utf8');

test('vendor phone is no longer directly selectable while write and RPC paths remain', () => {
  assert.match(migration, /REVOKE SELECT\s*\(phone_number\)[\s\S]*?FROM authenticated/i);
  assert.match(migration, /get_vendor_phone\(uuid\)/);
  assert.match(migration, /get_my_profile\(\)/);
  assert.doesNotMatch(migration, /DROP FUNCTION|REVOKE EXECUTE/i);
  assert.doesNotMatch(migration, /REVOKE UPDATE/i);
  assert.match(migration, /DROP POLICY IF EXISTS share_links_anon_read/i);
  assert.match(migration, /REVOKE ALL PRIVILEGES\s+ON TABLE public\.share_links\s+FROM anon/i);
  assert.match(migration, /CREATE OR REPLACE FUNCTION public\.resolve_share_link\(p_token text\)/i);
  assert.match(migration, /link\.token = p_token/);
  assert.match(migration, /link\.expires_at > pg_catalog\.now\(\)/);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.resolve_share_link\(text\) TO anon, authenticated/i);
  assert.match(migration, /REVOKE ALL PRIVILEGES[\s\S]*?public\.audit_logs[\s\S]*?public\.sales[\s\S]*?FROM anon/i);
  assert.match(migration, /REVOKE ALL PRIVILEGES[\s\S]*?public\.share_link_requests[\s\S]*?FROM anon, authenticated/i);
  assert.match(migration, /REVOKE ALL PRIVILEGES[\s\S]*?public\.audit_logs[\s\S]*?public\.sales[\s\S]*?FROM anon/i);
  assert.match(migration, /REVOKE ALL PRIVILEGES[\s\S]*?public\.share_link_requests[\s\S]*?FROM anon, authenticated/i);
});

test('public image URL delivery is preserved while bucket-wide enumeration is removed', () => {
  assert.match(migration, /DROP POLICY IF EXISTS user_images_public_select\s+ON storage\.objects/i);
  assert.match(migration, /Users can view own images/);
  assert.doesNotMatch(migration, /ALTER BUCKET|UPDATE storage\.buckets|SET public\s*=\s*false/i);
  assert.match(verification, /user_images.*public/i);
  assert.match(verification, /Users can view own images/);
  assert.match(verification, /public\.share_links/);
  assert.match(verification, /legacy share_links table privileges/);
  assert.match(verification, /vendor-private GraphQL tables/);
  assert.match(verification, /share-products Edge Function lost service_role rate-limit access/);
  assert.match(verification, /resolve_share_link/);
  assert.match(catalog, /rpc\('resolve_share_link', \{ p_token: TOKEN \}\)/);
  assert.doesNotMatch(catalog, /from\('share_links'\)/);
});

test('read-only verification checks API-role phone access and storefront compatibility', () => {
  assert.match(verification, /BEGIN READ ONLY/);
  assert.match(verification, /SET LOCAL ROLE anon/);
  assert.match(verification, /SET LOCAL ROLE authenticated/);
  assert.match(verification, /has_column_privilege/);
  assert.match(verification, /get_vendor_phone/);
  assert.match(verification, /get_my_profile/);
  assert.match(verification, /resolve_referral_code/);
  assert.match(verification, /ROLLBACK/);
  assert.doesNotMatch(verification, /\b(INSERT INTO|UPDATE\s+public\.|DELETE FROM|TRUNCATE)\b/i);
});
