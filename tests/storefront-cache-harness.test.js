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
    IS_PROD: true,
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
    run(cachedMeta) {
      return context.refreshCatalogIncrementally(
        {},
        'vendor-test',
        'qs_catalog_cache_v1:vendor-test',
        cachedMeta,
        { id: 'vendor-test' },
        'Test Store'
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

  const result = await h.run([]);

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
