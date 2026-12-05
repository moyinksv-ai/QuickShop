'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'catalog.js'), 'utf8');
const start = source.indexOf('async function fetchCatalogSlugOwner(');
const end = source.indexOf('async function fetchCatalogProductMeta(', start);
assert.ok(start >= 0 && end > start, 'slug owner lookup helpers must remain extractable');
const helperSource = source.slice(start, end);

function makeHarness(result) {
  const calls = [];
  const context = {
    String,
    clientResult: result,
    client: {
      from(table) {
        calls.push(['from', table]);
        const builder = {
          select(columns) { calls.push(['select', columns]); return builder; },
          eq(column, value) { calls.push(['eq', column, value]); return builder; },
          maybeSingle() { calls.push(['maybeSingle']); return Promise.resolve(context.clientResult); }
        };
        return builder;
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(helperSource, context, { filename: 'catalog-slug-cache-harness.js' });
  return { context, calls };
}

test('cached slug ownership is checked through the public profile projection using only the requested slug', async () => {
  const h = makeHarness({ data: { id: 'vendor-a' }, error: null });
  const result = await h.context.fetchCatalogSlugOwner(h.context.client, 'old-store-name');

  assert.equal(result.data.id, 'vendor-a');
  assert.deepEqual(h.calls, [
    ['from', 'public_catalog_profiles'],
    ['select', 'id'],
    ['eq', 'slug', 'old-store-name'],
    ['maybeSingle']
  ]);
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
  const guard = source.indexOf('if (_cachedCatalog && STORE_ID && !_uuidPattern.test(STORE_ID))');
  const cachedStoreUse = source.indexOf('storeId = _cachedCatalog.storeId;', guard);
  assert.ok(guard >= 0 && cachedStoreUse > guard, 'slug owner must be checked before using the cached store ID');
  assert.match(source.slice(guard, cachedStoreUse), /fetchCatalogSlugOwner\(client, STORE_ID\)/);
  assert.match(source.slice(guard, cachedStoreUse), /_slugOwnerState === 'mismatch'/);
  assert.match(source.slice(guard, cachedStoreUse), /_slugOwnerState === 'missing'/);
  assert.match(source.slice(guard, cachedStoreUse), /navigator\.onLine !== false/);
});
