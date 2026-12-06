'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'catalog.js'), 'utf8');
const start = source.indexOf('async function fetchCatalogSlugProfile(');
const end = source.indexOf('async function fetchCatalogProductMeta(', start);
assert.ok(start >= 0 && end > start, 'slug owner lookup helpers must remain extractable');
const helperSource = source.slice(start, end);

function makeHarness(result) {
  const calls = [];
  const context = {
    String,
    AbortController,
    setTimeout,
    clearTimeout,
    clientResult: result,
    client: {
      from(table) {
        calls.push(['from', table]);
        const builder = {
          select(columns) { calls.push(['select', columns]); return builder; },
          eq(column, value) { calls.push(['eq', column, value]); return builder; },
          abortSignal(signal) { calls.push(['abortSignal', !!signal]); context.signal = signal; return builder; },
          maybeSingle() { calls.push(['maybeSingle']); return context.clientResult; }
        };
        return builder;
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(helperSource, context, { filename: 'catalog-slug-cache-harness.js' });
  return { context, calls };
}

test('cached slug lookup fetches ownership and entitlement profile in one bounded query', async () => {
  const profile = { id: 'vendor-a', is_active: true, is_founder: false, subscription_expires: '2027-01-01T00:00:00Z' };
  const h = makeHarness(Promise.resolve({ data: profile, error: null }));
  const result = await h.context.fetchCatalogSlugProfile(h.context.client, 'old-store-name', 50);

  assert.equal(result.data.id, 'vendor-a');
  assert.equal(result.data.is_active, true);
  assert.deepEqual(h.calls, [
    ['from', 'public_catalog_profiles'],
    ['select', 'id, business_name, name, tagline, is_active, is_founder, subscription_expires, location, delivery_available, avatar_url, slug'],
    ['eq', 'slug', 'old-store-name'],
    ['abortSignal', true],
    ['maybeSingle']
  ]);
});

test('slug profile lookup aborts and rejects when the bounded identity request times out', async () => {
  const h = makeHarness(new Promise(() => {}));
  await assert.rejects(h.context.fetchCatalogSlugProfile(h.context.client, 'old-store-name', 5), /timed out/);
  assert.equal(h.context.signal.aborted, true);
});

test('a cached slug is accepted only when its current canonical owner matches the cached store ID', () => {
  const h = makeHarness({ data: null, error: null });
  assert.equal(h.context.classifyCachedCatalogSlugOwner('vendor-a', { data: { id: 'vendor-a' }, error: null }), 'match');
  assert.equal(h.context.classifyCachedCatalogSlugOwner('vendor-a', { data: { id: 'vendor-b' }, error: null }), 'mismatch');
  assert.equal(h.context.classifyCachedCatalogSlugOwner('vendor-a', { data: null, error: null }), 'missing');
  assert.equal(h.context.classifyCachedCatalogSlugOwner('vendor-a', { data: null, error: { message: 'network error' } }), 'unavailable');
  assert.equal(h.context.classifyCachedCatalogSlugOwner('vendor-a', null), 'unavailable');
});

test('slug cache identity guard runs before cached store identity and products are accepted', () => {
  const guard = source.indexOf('if (_cachedCatalog && STORE_ID && !_uuidPattern.test(STORE_ID) && navigator.onLine !== false)');
  const cachedStoreUse = source.indexOf('storeId = _cachedCatalog.storeId;', guard);
  assert.ok(guard >= 0 && cachedStoreUse > guard, 'slug owner must be checked before using the cached store ID');
  assert.match(source.slice(guard, cachedStoreUse), /fetchCatalogSlugProfile\(client, STORE_ID, 5000\)/);
  assert.match(source.slice(guard, cachedStoreUse), /_slugOwnerState === 'mismatch'/);
  assert.match(source.slice(guard, cachedStoreUse), /_slugOwnerState === 'missing'/);
  assert.match(source.slice(guard, cachedStoreUse), /navigator\.onLine !== false/);
  assert.match(source.slice(guard, cachedStoreUse), /_cachedCatalog\.isStale = false/);
  assert.doesNotMatch(source.slice(guard, cachedStoreUse), /fetchCatalogProfile\(client, storeId\)/);
});
