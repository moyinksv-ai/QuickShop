'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migration = fs.readFileSync(
  path.join(__dirname, '..', 'supabase', 'migrations', '20261211161000_clean_public_store_identity.sql'),
  'utf8'
);

test('public store identity is nullable, unique and constrained to safe lowercase path segments', () => {
  assert.match(migration, /ADD COLUMN IF NOT EXISTS public_slug text/i);
  assert.match(migration, /CREATE UNIQUE INDEX IF NOT EXISTS profiles_public_slug_key[\s\S]*?ON public\.profiles \(public_slug\)/i);
  assert.match(migration, /profiles_public_slug_format[\s\S]*?public_slug ~ '\^\[a-z0-9\]\+\(-\[a-z0-9\]\+\)\*\$'/i);
  assert.match(migration, /WITH \(security_invoker = true\)/i);
  assert.match(migration, /GRANT SELECT \(public_slug\) ON TABLE public\.profiles TO anon, authenticated/i);
  assert.doesNotMatch(migration, /GRANT SELECT ON TABLE public\.profiles TO anon/i);
  assert.match(migration, /subscription_expires,[\s\S]*?public_slug[\s\S]*?FROM public\.profiles/i);
});

test('established legacy aliases are preserved without breaking stale-client profile updates', () => {
  assert.match(migration, /FUNCTION public\\.qs_guard_legacy_slug_alias\\(\\)/i);
  assert.match(migration, /OLD\\.slug IS NOT NULL AND NEW\\.slug IS DISTINCT FROM OLD\\.slug/i);
  assert.match(migration, /NEW\\.slug := OLD\\.slug/i);
  assert.doesNotMatch(migration, /Legacy store slug is a permanent share alias/i);
  assert.match(migration, /profiles_guard_legacy_slug_alias/i);
});

test('public slug allocation is authenticated, atomic, stable and uses numeric collision suffixes', () => {
  assert.match(migration, /FUNCTION public\.qs_get_or_create_public_slug\(\)/i);
  assert.match(migration, /v_user_id uuid := auth\.uid\(\)/i);
  assert.match(migration, /pg_advisory_xact_lock/i);
  assert.match(migration, /WHERE p\.public_slug = v_candidate/i);
  assert.match(migration, /v_candidate :=[\s\S]*?v_suffix::text/i);
  assert.match(migration, /GRANT EXECUTE ON FUNCTION public\.qs_get_or_create_public_slug\(\)\s+TO authenticated/i);
  assert.match(migration, /REVOKE ALL ON FUNCTION public\.qs_get_or_create_public_slug\(\)\s+FROM PUBLIC, anon/i);
  assert.match(migration, /RETURN v_existing/i);
  assert.match(migration, /\[0-9\]\{7,15\}/);
});

test('direct profile updates cannot overwrite the permanent public slug', () => {
  assert.match(migration, /FUNCTION public\.qs_guard_public_slug_immutable\(\)/i);
  assert.match(migration, /current_setting\('qs\.public_slug_write', true\)/i);
  assert.match(migration, /TG_OP = 'INSERT'/i);
  assert.match(migration, /NEW\.public_slug IS DISTINCT FROM OLD\.public_slug/i);
  assert.match(migration, /NEW\.id IS DISTINCT FROM auth\.uid\(\)/i);
  assert.match(migration, /set_config\('qs\.public_slug_write', '', true\)/i);
  assert.match(migration, /profiles_guard_public_slug_immutable/i);
});

test('clean public paths use a separate resolver and leave legacy slug RPC untouched', () => {
  assert.match(migration, /FUNCTION public\.qs_get_public_store\(p_public_slug text\)/i);
  assert.match(migration, /WHERE pcp\.public_slug = p_public_slug/i);
  assert.match(migration, /CROSS JOIN LATERAL public\.qs_get_store\(pcp\.id::text\)/i);
  assert.doesNotMatch(migration, /CREATE OR REPLACE FUNCTION public\.qs_get_store\(/i);
  assert.doesNotMatch(migration, /UPDATE public\.profiles\s+SET slug\s*=\s*NULL/i);
});
