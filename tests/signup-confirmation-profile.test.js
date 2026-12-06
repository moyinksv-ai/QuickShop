'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.join(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
const migrationPath = path.join(root, 'supabase/migrations/20261206120000_preserve_omitted_profile_fields.sql');
const migration = fs.readFileSync(migrationPath, 'utf8');

const helperStart = appSource.indexOf('function buildSignupProfilePatch(');
const helperEnd = appSource.indexOf('async function hydrateSignupProfileFromAuthUser(', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'signup profile merge helper must exist');
const helperSource = appSource.slice(helperStart, helperEnd);

function buildPatch(user, existingProfile) {
  const sandbox = {};
  vm.runInNewContext(helperSource + '\nthis.buildSignupProfilePatch = buildSignupProfilePatch;', sandbox);
  return sandbox.buildSignupProfilePatch(user, existingProfile);
}

test('verified signup hydrates submitted name and business name from auth metadata on any device', () => {
  const patch = buildPatch({
    id: 'new-user',
    email: 'vendor@example.com',
    created_at: '2026-12-06T10:00:00.000Z',
    user_metadata: { full_name: 'A Vendor', business_name: 'A Vendor Store' }
  }, { name: null, business_name: 'My Store', email: 'vendor@example.com', created_at: '2026-12-06T10:00:00.000Z' });
  assert.equal(patch.name, 'A Vendor');
  assert.equal(patch.businessName, 'A Vendor Store');
  assert.equal(patch.email, undefined);
  assert.equal(patch.createdAt, undefined);
});

test('existing customized profile values are not overwritten by stale signup metadata', () => {
  const patch = buildPatch({
    id: 'existing-user',
    email: 'vendor@example.com',
    user_metadata: { full_name: 'Old Name', business_name: 'Old Store' }
  }, { name: 'Current Name', business_name: 'Current Store', email: 'vendor@example.com', created_at: '2025-01-01T00:00:00.000Z' });
  assert.equal(Object.keys(patch).length, 0);
});

test('optional blank business name preserves the database default instead of writing null', () => {
  const patch = buildPatch({
    id: 'new-user',
    email: 'vendor@example.com',
    user_metadata: { full_name: 'A Vendor', business_name: '' }
  }, { name: null, business_name: 'My Store', email: 'vendor@example.com' });
  assert.equal(patch.name, 'A Vendor');
  assert.equal(Object.prototype.hasOwnProperty.call(patch, 'businessName'), false);
});

test('signup does not attempt profile RPC before email verification creates a session', () => {
  const signupStart = appSource.indexOf("const signupForm = $('signupForm');");
  const signupEnd = appSource.indexOf("const btnSendReset = $('btnSendReset');", signupStart);
  assert.ok(signupStart >= 0 && signupEnd > signupStart);
  const signupHandler = appSource.slice(signupStart, signupEnd);
  const verificationNotice = signupHandler.indexOf('showVerificationNotice(email)');
  assert.ok(verificationNotice >= 0);
  assert.doesNotMatch(signupHandler.slice(0, verificationNotice), /setUserProfile\s*\(/);
  assert.match(signupHandler, /full_name:\s*name/);
  assert.match(signupHandler, /business_name:\s*business\s*\|\|\s*null/);
});

test('verified auth handling hydrates the profile before first cloud sync and is bounded', () => {
  const authStart = appSource.indexOf('async function handleAuthUser(user)');
  const authEnd = appSource.indexOf('let _signOutRequestInProgress', authStart);
  assert.ok(authStart >= 0 && authEnd > authStart);
  const authHandler = appSource.slice(authStart, authEnd);
  const hydrateAt = authHandler.indexOf('hydrateSignupProfileFromAuthUser(user)');
  const syncAt = authHandler.indexOf('syncCloudData(user, { force: true })');
  assert.ok(hydrateAt >= 0 && syncAt > hydrateAt);
  assert.match(authHandler, /setTimeout\(\(\) => resolve\(false\), 5000\)/);
  assert.match(authSourceForOtp(), /verifyOtp\(\{ email, token: code, type: 'signup' \}\)/);
});

function authSourceForOtp() {
  return appSource.slice(appSource.indexOf("const btnCheckVerification"), appSource.indexOf("const btnLogoutFromVerification"));
}

test('profile RPC migration preserves omitted values and hardens SECURITY DEFINER execution', () => {
  assert.ok(migration.includes('CREATE OR REPLACE FUNCTION public.upsert_my_profile(p jsonb)'));
  for (const key of ['name', 'business_name', 'email', 'avatar_url']) {
    assert.ok(migration.includes("v_payload ? '" + key + "'"));
  }
  assert.ok(migration.includes('ELSE public.profiles.business_name END'));
  assert.ok(migration.includes('ELSE public.profiles.name END'));
  assert.ok(migration.includes('SECURITY DEFINER'));
  assert.ok(migration.includes("SET search_path TO 'public', 'pg_temp'"));
  assert.match(migration, /IF v_user_id IS NULL THEN[\s\S]*?ERRCODE = '28000'/,
    'the SECURITY DEFINER profile RPC must reject anonymous calls');

  const phoneStart = migration.indexOf('CREATE OR REPLACE FUNCTION public.get_vendor_phone(store_id uuid)');
  const phoneEnd = migration.indexOf('$function$;', phoneStart);
  assert.ok(phoneStart >= 0 && phoneEnd > phoneStart);
  const phoneFunction = migration.slice(phoneStart, phoneEnd);
  assert.ok(phoneFunction.includes('is_active IS TRUE'));
  assert.ok(phoneFunction.includes('is_founder IS TRUE'));
  assert.ok(phoneFunction.includes('subscription_expires >= now()'));
  assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.get_vendor_phone(uuid) FROM PUBLIC'));
  assert.ok(migration.includes('GRANT EXECUTE ON FUNCTION public.get_vendor_phone(uuid) TO anon, authenticated, service_role'));

  for (const fn of [
    'get_my_products()',
    'get_my_profile()',
    'upsert_my_products(jsonb)',
    'qs_register_listing(uuid, text, text, text, numeric, text, uuid)'
  ]) {
    assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.' + fn + ' FROM PUBLIC, anon'));
    assert.ok(migration.includes('GRANT EXECUTE ON FUNCTION public.' + fn + ' TO authenticated'));
  }
  for (const fn of [
    'handle_activation_referral()',
    'handle_new_user()',
    'qs_sync_canonical_image()',
    'rls_auto_enable()'
  ]) {
    assert.ok(migration.includes('REVOKE ALL ON FUNCTION public.' + fn + ' FROM PUBLIC, anon, authenticated'));
  }
});
