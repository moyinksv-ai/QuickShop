'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const route = require('../public-store-route.js');

test('clean public store paths accept only one lowercase slug segment', () => {
  assert.equal(route.parsePath('/shopwithsuccie'), 'shopwithsuccie');
  assert.equal(route.parsePath('/shop-with-succie/'), 'shop-with-succie');
  assert.equal(route.parsePath('/shop-2026'), 'shop-2026');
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
  assert.equal(route.isReserved('market-hub'), false);
});
