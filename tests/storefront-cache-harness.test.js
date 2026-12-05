'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const source = fs.readFileSync(path.join(root, 'catalog.js'), 'utf8');
const start = source.indexOf('async function refreshCatalogIncrementally(');
const end = source.indexOf('/* ── PRODUCT DETAIL OVERLAY', start);
assert.ok(start >= 0 && end > start, 'storefront freshness function must be extractable for its behavior harness');
const functionSource = source.slice(start, end);
const cacheStart = source.indexOf('var CATALOG_CACHE_PREFIX');
const cacheEnd = source.indexOf('function catalogProductSelect', cacheStart);
assert.ok(cacheStart >= 0 && cacheEnd > cacheStart, 'storefront cache helpers must be extractable');
const cacheSource = source.slice(cacheStart, cacheEnd);

function product(id, updatedAt, qty) {
  return {
    id,
    user_id: 'vendor-test',
    name: 'Product ' + id,
    price: 100,
    qty,
    category: 'Test',
    image_url: null,
    image_url2: null,
    icon: null,
    description: '',
    updated_at: updatedAt
  };
}

function makeHarness(options) {
  const opts = options || {};
  const writes = [];
  const fetchCalls = [];
  const renders = [];
  const context = {
    allProducts: (opts.products || []).slice(),
    _catalogRealtimeRevision: 0,
    IS_PROD: true,
    setTimeout,
    console: { warn() {} },
    localStorage: {
      getItem() {
        return JSON.stringify({ profile: { id: 'vendor-test' } });
      }
    },
    catalogCacheKey(key) { return key; },
    buildCatalogMeta(rows) {
      return (rows || []).map((row) => ({
        id: String(row.id),
        updatedAt: row.updated_at || null,
        qty: typeof row.qty === 'number' ? row.qty : null
      }));
    },
    catalogProductForCache(row) {
      return row ? { ...row } : null;
    },
    fetchCatalogProductMeta: async () => ({
      data: opts.metaRows || [],
      error: opts.metaError || null
    }),
    fetchCatalogProductsByIds: async (_client, _storeId, ids) => {
      fetchCalls.push(ids.slice());
      return {
        data: opts.fetchedRows || [],
        error: opts.fetchError || null
      };
    },
    writeCatalogCache(...args) { writes.push(args); },
    renderCatalogProductState(name) { renders.push(name); }
  };
  vm.createContext(context);
  vm.runInContext(functionSource, context, { filename: 'catalog-refresh-harness.js' });
  return {
    context,
    writes,
    fetchCalls,
    renders,
    run(cachedMeta, isBootstrap) {
      return context.refreshCatalogIncrementally(
        {},
        'vendor-test',
        'qs_catalog_cache_v1:vendor-test',
        cachedMeta,
        { id: 'vendor-test' },
        'Test Store',
        Boolean(isBootstrap),
        Date.now()
      );
    },
    runWithRetry(cachedMeta, isBootstrap) {
      return context.refreshCatalogIncrementallyWithRetry(
        {},
        'vendor-test',
        'qs_catalog_cache_v1:vendor-test',
        cachedMeta,
        { id: 'vendor-test' },
        'Test Store',
        Boolean(isBootstrap),
        Date.now()
      );
    }
  };
}

test('an initially empty cached storefront fetches its first newly added product immediately', async () => {
  const first = product('first-product', '2026-12-04T07:00:00.000Z', 4);
  const h = makeHarness({
    products: [],
    metaRows: [{ id: first.id, updated_at: first.updated_at, qty: first.qty }],
    fetchedRows: [first]
  });

  const result = await h.run([]);

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(JSON.stringify(h.fetchCalls), JSON.stringify([['first-product']]));
  assert.equal(h.context.allProducts.length, 1);
  assert.equal(h.context.allProducts[0].id, 'first-product');
  assert.equal(h.writes.length, 1);
});

test('a non-empty full bootstrap catalogue seeds fingerprints without fetching the same rows twice', async () => {
  const existing = product('existing-product', '2026-12-04T07:00:00.000Z', 2);
  const h = makeHarness({
    products: [existing],
    metaRows: [{ id: existing.id, updated_at: existing.updated_at, qty: existing.qty }]
  });

  const result = await h.run([], true);

  assert.equal(result.ok, true);
  assert.equal(result.changed, false);
  assert.deepEqual(h.fetchCalls, []);
  assert.equal(h.context.allProducts.length, 1);
  assert.equal(h.writes.length, 1);
});

test('a removed or out-of-stock product is removed from the cached storefront', async () => {
  const existing = product('now-out-of-stock', '2026-12-04T06:00:00.000Z', 1);
  const h = makeHarness({
    products: [existing],
    metaRows: []
  });

  const result = await h.run([{
    id: existing.id,
    updatedAt: existing.updated_at,
    qty: existing.qty
  }]);

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(h.context.allProducts.length, 0);
  assert.equal(h.renders.length, 1);
  assert.equal(h.writes.length, 1);
});

test('a failed metadata probe does not advance the cached snapshot timestamp', async () => {
  const h = makeHarness({
    products: [product('existing-product', '2026-12-04T06:00:00.000Z', 1)],
    metaError: { message: 'network unavailable' }
  });

  const result = await h.run([{ id: 'existing-product', updatedAt: 'old', qty: 1 }]);

  assert.equal(result.ok, false);
  assert.equal(h.writes.length, 0);
});

test('a failed changed-product fetch does not persist incomplete reconciliation', async () => {
  const existing = product('existing-product', '2026-12-04T06:00:00.000Z', 1);
  const h = makeHarness({
    products: [existing],
    metaRows: [
      { id: existing.id, updated_at: existing.updated_at, qty: existing.qty },
      { id: 'new-product', updated_at: '2026-12-04T07:00:00.000Z', qty: 3 }
    ],
    fetchError: { message: 'fetch failed' }
  });

  const result = await h.run([{
    id: existing.id,
    updatedAt: existing.updated_at,
    qty: existing.qty
  }]);

  assert.equal(result.ok, false);
  assert.equal(JSON.stringify(h.fetchCalls), JSON.stringify([['new-product']]));
  assert.equal(h.context.allProducts.length, 1);
  assert.equal(h.writes.length, 0);
});


test('a cached non-empty catalogue with empty fingerprints fetches a changed product', async () => {
  const cached = product('cached-product', '2026-12-04T06:00:00.000Z', 2);
  cached.price = 100;
  const current = product('cached-product', '2026-12-04T07:00:00.000Z', 2);
  current.price = 175;
  const h = makeHarness({
    products: [cached],
    metaRows: [{ id: current.id, updated_at: current.updated_at, qty: current.qty }],
    fetchedRows: [current]
  });

  const result = await h.run([], false);

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(JSON.stringify(h.fetchCalls), JSON.stringify([['cached-product']]));
  assert.equal(h.context.allProducts[0].price, 175);
  assert.equal(h.writes.length, 1);
});

test('a cached product without updated_at is fetched rather than assumed fresh', async () => {
  const cached = product('missing-cached-timestamp', null, 3);
  cached.price = 100;
  const current = product('missing-cached-timestamp', '2026-12-04T07:00:00.000Z', 3);
  current.price = 125;
  const h = makeHarness({
    products: [cached],
    metaRows: [{ id: current.id, updated_at: current.updated_at, qty: current.qty }],
    fetchedRows: [current]
  });

  const result = await h.run([], false);

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(JSON.stringify(h.fetchCalls), JSON.stringify([['missing-cached-timestamp']]));
  assert.equal(h.context.allProducts[0].price, 125);
});

test('a price edit at unchanged quantity is detected by updated_at', async () => {
  const cached = product('price-edit', '2026-12-04T06:00:00.000Z', 5);
  cached.price = 250;
  const current = product('price-edit', '2026-12-04T07:00:00.000Z', 5);
  current.price = 300;
  const h = makeHarness({
    products: [cached],
    metaRows: [{ id: current.id, updated_at: current.updated_at, qty: current.qty }],
    fetchedRows: [current]
  });

  const result = await h.run([{
    id: cached.id,
    updatedAt: cached.updated_at,
    qty: cached.qty
  }], false);

  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(JSON.stringify(h.fetchCalls), JSON.stringify([['price-edit']]));
  assert.equal(h.context.allProducts[0].price, 300);
});

test('a realtime deletion interrupts an in-flight changed-row fetch without resurrecting the row', async () => {
  const cached = product('deleted-during-fetch', '2026-12-04T06:00:00.000Z', 2);
  const staleFetchedRow = product('deleted-during-fetch', '2026-12-04T07:00:00.000Z', 2);
  const h = makeHarness({
    products: [cached],
    metaRows: [{ id: cached.id, updated_at: staleFetchedRow.updated_at, qty: staleFetchedRow.qty }],
    fetchedRows: [staleFetchedRow]
  });

  h.context.fetchCatalogProductsByIds = async (_client, _storeId, ids) => {
    h.fetchCalls.push(ids.slice());
    // Simulate the synchronous part of the Realtime DELETE handler while the
    // earlier PostgREST request is still in flight.
    h.context.allProducts = [];
    h.context._catalogRealtimeRevision += 1;
    h.context.writeCatalogCache(
      'qs_catalog_cache_v1:vendor-test',
      'vendor-test',
      { id: 'vendor-test' },
      [],
      [],
      Date.now()
    );
    return { data: [staleFetchedRow], error: null };
  };

  const result = await h.run([{
    id: cached.id,
    updatedAt: cached.updated_at,
    qty: cached.qty
  }], false);

  assert.equal(result.ok, false);
  assert.equal(result.interrupted, true);
  assert.equal(h.context.allProducts.length, 0);
  assert.equal(h.writes.length, 1, 'only the realtime handler cache write should remain');
});

test('profile revalidation age is independent of successful product-cache writes', () => {
  const now = Date.now();
  const store = new Map();
  const context = {
    Date: { now: () => now },
    localStorage: {
      getItem(key) { return store.get(key) || null; },
      setItem(key, value) { store.set(key, value); }
    }
  };
  vm.createContext(context);
  vm.runInContext(cacheSource, context, { filename: 'storefront-cache-helpers.js' });

  const key = context.catalogCacheKey('vendor-test');
  store.set(key, JSON.stringify({
    version: 1,
    savedAt: now - 60 * 60 * 1000,
    profileCheckedAt: now - 10 * 60 * 1000,
    storeId: 'vendor-test',
    profile: { id: 'vendor-test' },
    products: [],
    meta: []
  }));

  const recentlyChecked = context.readCatalogCache('vendor-test');
  assert.equal(recentlyChecked.isStale, false);

  context.writeCatalogCache('vendor-test', 'vendor-test', { id: 'vendor-test' }, [], []);
  const written = JSON.parse(store.get(key));
  assert.equal(written.profileCheckedAt, now - 10 * 60 * 1000);
  assert.ok(written.savedAt >= now - 1000);

  written.profileCheckedAt = now - 31 * 60 * 1000;
  store.set(key, JSON.stringify(written));
  assert.equal(context.readCatalogCache('vendor-test').isStale, true);

  written.savedAt = now - 60 * 60 * 1000;
  written.profileCheckedAt = null;
  store.set(key, JSON.stringify(written));
  context.writeCatalogCache('vendor-test', 'vendor-test', { id: 'vendor-test' }, [], []);
  const recovered = JSON.parse(store.get(key));
  assert.equal(recovered.profileCheckedAt, now - 60 * 60 * 1000,
    'an invalid profile timestamp must fall back to the old snapshot time, not now');
  assert.equal(context.readCatalogCache('vendor-test').isStale, true);
});


test('a page-entry metadata interruption retries once against the latest Realtime baseline', async () => {
  const cached = product('realtime-added', '2026-12-04T06:00:00.000Z', 2);
  const current = product('realtime-added', '2026-12-04T07:00:00.000Z', 2);
  const metaRows = [{ id: current.id, updated_at: current.updated_at, qty: current.qty }];
  const h = makeHarness({
    products: [cached],
    metaRows,
    fetchedRows: [current]
  });
  let metaCalls = 0;
  h.context.fetchCatalogProductMeta = async () => {
    metaCalls += 1;
    if (metaCalls === 1) h.context._catalogRealtimeRevision += 1;
    return { data: metaRows, error: null };
  };

  const result = await h.runWithRetry([{
    id: cached.id,
    updatedAt: cached.updated_at,
    qty: cached.qty
  }], false);

  assert.equal(metaCalls, 2, 'one interrupted probe must cause exactly one retry');
  assert.equal(result.ok, true);
  assert.equal(result.changed, true);
  assert.equal(JSON.stringify(h.fetchCalls), JSON.stringify([['realtime-added']]));
  assert.equal(h.context.allProducts[0].updated_at, current.updated_at);
  assert.equal(h.writes.length, 1);
});

test('a changed-row interruption retries after Realtime deletion without resurrecting the deleted product', async () => {
  const cached = product('deleted-during-retry', '2026-12-04T06:00:00.000Z', 2);
  const staleFetchedRow = product('deleted-during-retry', '2026-12-04T07:00:00.000Z', 2);
  const h = makeHarness({
    products: [cached],
    metaRows: [{ id: cached.id, updated_at: staleFetchedRow.updated_at, qty: staleFetchedRow.qty }],
    fetchedRows: [staleFetchedRow]
  });
  let metaCalls = 0;
  let fetchCalls = 0;
  h.context.fetchCatalogProductMeta = async () => {
    metaCalls += 1;
    return {
      data: metaCalls === 1
        ? [{ id: cached.id, updated_at: staleFetchedRow.updated_at, qty: staleFetchedRow.qty }]
        : [],
      error: null
    };
  };
  h.context.fetchCatalogProductsByIds = async () => {
    fetchCalls += 1;
    h.context.allProducts = [];
    h.context._catalogRealtimeRevision += 1;
    h.context.writeCatalogCache(
      'qs_catalog_cache_v1:vendor-test',
      'vendor-test',
      { id: 'vendor-test' },
      [],
      [],
      Date.now()
    );
    return { data: [staleFetchedRow], error: null };
  };

  const result = await h.runWithRetry([{
    id: cached.id,
    updatedAt: cached.updated_at,
    qty: cached.qty
  }], false);

  assert.equal(metaCalls, 2);
  assert.equal(fetchCalls, 1);
  assert.equal(result.ok, true);
  assert.equal(h.context.allProducts.length, 0);
  assert.equal(h.writes.length, 2, 'Realtime deletion and the successful retry each persist the empty catalogue');
});

test('storefront freshness retry is bounded to one retry when Realtime keeps interrupting', async () => {
  const h = makeHarness({ products: [] });
  let metaCalls = 0;
  h.context.fetchCatalogProductMeta = async () => {
    metaCalls += 1;
    h.context._catalogRealtimeRevision += 1;
    return { data: [], error: null };
  };

  const result = await h.runWithRetry([], false);

  assert.equal(result.interrupted, true);
  assert.equal(metaCalls, 2, 'the initial probe plus one retry is the hard limit');
  assert.equal(h.writes.length, 0);
});
