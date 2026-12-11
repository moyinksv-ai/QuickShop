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

const cacheStart = source.indexOf('var CATALOG_CACHE_PREFIX');
const cacheEnd = source.indexOf('function catalogProductSelect', cacheStart);
assert.ok(cacheStart >= 0 && cacheEnd > cacheStart, 'storefront cache helpers must remain extractable');
const cacheSource = source.slice(cacheStart, cacheEnd);

function makeCacheHarness() {
  const store = new Map();
  const context = {
    localStorage: {
      getItem(key) { return store.has(key) ? store.get(key) : null; },
      setItem(key, value) { store.set(key, value); },
      removeItem(key) { store.delete(key); }
    }
  };
  vm.createContext(context);
  vm.runInContext(cacheSource, context, { filename: 'storefront-slug-cache-storage-harness.js' });
  return { context, store };
}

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
    ['select', 'id, business_name, name, tagline, is_active, is_founder, subscription_expires, location, delivery_available, avatar_url, slug, public_slug'],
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
  assert.match(source.slice(guard, cachedStoreUse), /fetchCatalogSlugProfile\(client, STORE_ID, 5000, CATALOG_IDENTITY_COLUMN\)/);
  assert.match(source.slice(guard, cachedStoreUse), /_slugOwnerState === 'mismatch'/);
  assert.match(source.slice(guard, cachedStoreUse), /_slugOwnerState === 'missing'/);
  assert.match(source.slice(guard, cachedStoreUse), /navigator\.onLine !== false/);
  assert.match(source.slice(guard, cachedStoreUse), /_cachedCatalog\.isStale = false/);
  assert.doesNotMatch(source.slice(guard, cachedStoreUse), /fetchCatalogProfile\(client, storeId\)/);
});


test('confirmed slug mismatch and missing owner remove only the requested persistent slug cache', () => {
  for (const state of ['mismatch', 'missing']) {
    const h = makeCacheHarness();
    const key = h.context.catalogCacheKey('old-store-name');
    const unrelatedKey = h.context.catalogCacheKey('another-store');
    h.context.localStorage.setItem(key, JSON.stringify({ version: 1, savedAt: Date.now(), storeId: 'vendor-a', products: [], meta: [] }));
    h.context.localStorage.setItem(unrelatedKey, 'unrelated');

    assert.equal(h.context.invalidateCatalogCacheForSlugOwner('old-store-name', state), true);
    assert.equal(h.context.localStorage.getItem(key), null, state + ' must invalidate the old vendor snapshot');
    assert.equal(h.context.localStorage.getItem(unrelatedKey), 'unrelated', 'other storefront caches must remain untouched');
  }
});

test('matching and unavailable slug lookups preserve the persistent cache', () => {
  for (const state of ['match', 'unavailable']) {
    const h = makeCacheHarness();
    const key = h.context.catalogCacheKey('old-store-name');
    const snapshot = JSON.stringify({ version: 1, savedAt: Date.now(), storeId: 'vendor-a', products: [], meta: [] });
    h.context.localStorage.setItem(key, snapshot);

    assert.equal(h.context.invalidateCatalogCacheForSlugOwner('old-store-name', state), false);
    assert.equal(h.context.localStorage.getItem(key), snapshot, state + ' must not destroy the offline snapshot');
  }
});

test('a failed bootstrap after confirmed slug mismatch cannot revive the old snapshot offline', () => {
  const h = makeCacheHarness();
  const key = h.context.catalogCacheKey('reassigned-store-name');
  h.context.localStorage.setItem(key, JSON.stringify({
    version: 1,
    savedAt: Date.now(),
    profileCheckedAt: Date.now(),
    storeId: 'vendor-a',
    profile: { id: 'vendor-a' },
    products: [{ id: 'vendor-a-product' }],
    meta: [{ id: 'vendor-a-product' }]
  }));

  // Online identity lookup positively identifies a different owner. The
  // authoritative bootstrap may then fail; a later offline read must be empty.
  assert.equal(h.context.invalidateCatalogCacheForSlugOwner('reassigned-store-name', 'mismatch'), true);
  const laterOfflineCache = h.context.readCatalogCache('reassigned-store-name');
  assert.equal(laterOfflineCache, null);
});

test('page-entry slug guard applies persistent invalidation only after a confirmed owner classification', () => {
  const guard = source.indexOf('if (_cachedCatalog && STORE_ID && !_uuidPattern.test(STORE_ID) && navigator.onLine !== false)');
  const end = source.indexOf('if (_cachedCatalog) {', guard);
  const guardSource = source.slice(guard, end);
  const classify = guardSource.indexOf('classifyCachedCatalogSlugOwner(');
  const invalidate = guardSource.indexOf('invalidateCatalogCacheForSlugOwner(_catalogCacheInput, _slugOwnerState)');
  const missing = guardSource.indexOf("_slugOwnerState === 'missing'");
  assert.ok(guard >= 0 && end > guard);
  assert.ok(classify >= 0 && invalidate > classify && missing > invalidate,
    'owner classification must precede the selective persistent invalidation');
  assert.match(guardSource, /_slugOwnerState === 'mismatch' \|\| _slugOwnerState === 'unavailable'/);
  assert.match(guardSource, /catch \(_\) \{[\s\S]*?discardCachedCatalogForBootstrap\(\);/);
  assert.doesNotMatch(guardSource.slice(guardSource.indexOf('} catch (_) {')), /invalidateCatalogCacheForSlugOwner/,
    'lookup exceptions/timeouts must preserve the persistent offline snapshot');
});


test('clean public slug cache ownership is checked against public_slug, not the legacy slug', async () => {
  const calls = [];
  const result = { data: { id: 'vendor-clean' }, error: null };
  const context = {
    String,
    AbortController,
    setTimeout,
    clearTimeout,
    client: {
      from(table) {
        calls.push(['from', table]);
        const builder = {
          select(columns) { calls.push(['select', columns]); return builder; },
          eq(column, value) { calls.push(['eq', column, value]); return builder; },
          abortSignal() { return builder; },
          maybeSingle() { return Promise.resolve(result); }
        };
        return builder;
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(helperSource, context, { filename: 'catalog-public-slug-harness.js' });
  const lookup = await context.fetchCatalogSlugProfile(context.client, 'shopwithsuccie', 50, 'public_slug');

  assert.equal(lookup.data.id, 'vendor-clean');
  assert.deepEqual(calls[0], ['from', 'public_catalog_profiles']);
  assert.equal(calls[1][0], 'select');
  assert.match(calls[1][1], /public_slug/);
  assert.deepEqual(calls[2], ['eq', 'public_slug', 'shopwithsuccie']);
});

test('clean public slug routing uses its dedicated RPC and never the legacy resolver', () => {
  assert.match(source, /var IS_PUBLIC_SLUG =/);
  assert.match(source, /client\.rpc\('qs_get_public_store', \{ p_public_slug: STORE_ID \}\)/);
  assert.match(source, /client\.rpc\('qs_get_store', \{ p_slug_or_id: STORE_ID \}\)/);
  assert.match(source, /\.eq\(CATALOG_IDENTITY_COLUMN, STORE_ID\)/);
  assert.match(source, /var SELLER_PHONE = ''/);
  assert.doesNotMatch(source.slice(0, source.indexOf('var MARKET_ORIGIN')), /_p\.get\('phone'\)/);
});
