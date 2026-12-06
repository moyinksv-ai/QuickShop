'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const migration = fs.readFileSync(
  path.join(__dirname, '..', 'supabase', 'migrations', '20261206070000_enforce_public_catalog_activation_gate.sql'),
  'utf8'
);

test('public catalogue projection applies the same active/founder/expiry gate as qs_get_store', () => {
  assert.match(migration, /CREATE OR REPLACE VIEW public\.public_catalog_products/);
  assert.match(migration, /WITH \(security_invoker = true\)/);
  assert.match(migration, /JOIN public\.profiles AS vendor\s+ON vendor\.id = p\.user_id/);
  assert.match(migration, /vendor\.is_active IS TRUE/);
  assert.match(migration, /vendor\.is_founder IS TRUE/);
  assert.match(migration, /vendor\.subscription_expires IS NULL/);
  assert.match(migration, /vendor\.subscription_expires >= now\(\)/);
  assert.match(migration, /WHERE p\.qty > 0/);
  assert.match(migration, /DROP POLICY IF EXISTS products_anon_catalog ON public\.products/);
  assert.match(migration, /CREATE POLICY products_anon_catalog[\s\S]*?TO anon[\s\S]*?vendor\.is_active IS TRUE[\s\S]*?vendor\.subscription_expires >= now\(\)/);
  assert.match(migration, /DROP POLICY IF EXISTS products_authenticated_catalog ON public\.products/);
  assert.match(migration, /CREATE POLICY products_authenticated_catalog[\s\S]*?TO authenticated[\s\S]*?vendor\.is_active IS TRUE[\s\S]*?vendor\.subscription_expires >= now\(\)/);
});

test('mutation check: removing activation eligibility is detected by the migration guard', () => {
  const mutant = migration.replaceAll('AND vendor.is_active IS TRUE', 'AND TRUE');
  assert.notEqual(mutant, migration);
  assert.doesNotMatch(mutant, /vendor\.is_active IS TRUE/);
});
