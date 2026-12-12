'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const route = require('../public-store-route.js');

test('clean public store paths accept only one lowercase slug segment', () => {
  assert.equal(route.parsePath('/shopwithsuccie'), 'shopwithsuccie');
  assert.equal(route.parsePath('/shopsuccie/'), 'shopsuccie');
  assert.equal(route.parsePath('/shop2026'), 'shop2026');
  assert.equal(route.parsePath('/shop-with-succie'), null);
  assert.equal(route.parsePath('/shop-2026'), null);
});

test('reserved application routes are never interpreted as public stores', () => {
  for (const path of [
    '/api', '/market', '/search', '/admin', '/r', '/store', '/login',
    '/signup', '/account', '/settings', '/dashboard', '/referral',
    '/activate', '/auth', '/terms', '/privacy', '/support', '/help',
    '/about', '/contact', '/pricing', '/verify', '/reset', '/forgot-password'
  ]) {
    assert.equal(route.parsePath(path), null, path);
  }
});

test('UUIDs, files, encoded separators and multi-segment routes remain outside clean-store routing', () => {
  assert.equal(route.parsePath('/550e8400-e29b-41d4-a716-446655440000'), null);
  assert.equal(route.parsePath('/index.html'), null);
  assert.equal(route.parsePath('/shop%2Fsuccie'), null);
  assert.equal(route.parsePath('/r/0123456789abcdef'), null);
  assert.equal(route.parsePath('/shop/succie'), null);
  assert.equal(route.parsePath('/UPPERCASE'), null);
  assert.equal(route.parsePath('/'), null);
  assert.equal(route.parsePath('/' + 'a'.repeat(61)), null);
});

test('reserved check is exact and does not block ordinary vendor names', () => {
  assert.equal(route.isReserved('market'), true);
  assert.equal(route.isReserved('marketshop'), false);
  assert.equal(route.isReserved('forgotpassword'), true);
});

 
test('the route helper loads before the bootstrap and clean path identity is selected before query aliases', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const root = path.resolve(__dirname, '..');
  const index = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
  const init = fs.readFileSync(path.join(root, 'qs-init.js'), 'utf8');
  const catalog = fs.readFileSync(path.join(root, 'catalog.js'), 'utf8');
  const share = fs.readFileSync(path.join(root, 'share-catalog.js'), 'utf8');
  const app = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');

  assert.ok(index.indexOf('<script src="public-store-route.js"') < index.indexOf('<script src="qs-init.js"'));
  assert.match(init, /QSPublicStoreRoute\.parsePath\(window\.location\.pathname\)/);
  assert.match(init, /window\.__QS_PUBLIC_STORE_SLUG = cleanPublicSlug/);
  assert.match(init, /catalog\.js\?qs-clean=2.1.17/);
  assert.match(catalog, /var IS_PUBLIC_SLUG = !!_cleanPublicSlug/);
  assert.match(catalog, /var STORE_ID = \(IS_PUBLIC_SLUG \? _cleanPublicSlug/);
  assert.match(share, /rpc\('qs_get_or_create_public_slug'\)/);
  assert.match(share, /BASE_URL \+ '\/' \+ encodeURIComponent\(publicSlug\)/);
  assert.doesNotMatch(share, /&phone=/);
  assert.doesNotMatch(app, /update\(\{ slug: null \}\)/);
});
