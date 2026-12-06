'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const marketSource = fs.readFileSync(path.join(__dirname, '..', 'search.html'), 'utf8');
const start = marketSource.indexOf('async function reconcileMarketChangedProducts');
const end = marketSource.indexOf('var _marketReconcilePromise', start);
assert.ok(start >= 0 && end > start, 'market reconciliation function must be present');
const reconcileSource = marketSource.slice(start, end);

function createHarness(changedRows) {
  const fullFetches = [];
  const builder = {
    select() { return this; },
    gte() { return this; },
    order() { return Promise.resolve({ data: changedRows, error: null }); }
  };
  const sandbox = {
    sb: { from: name => {
      assert.equal(name, 'qs_market_offers_v2');
      return builder;
    } },
    fetchAuthoritativeMarketPage: async freshness => {
      fullFetches.push(freshness);
      return { items: ['authoritative'], freshness, changed: true, authoritative: true };
    },
    _RECENT_PAGE: 12
  };
  vm.runInNewContext(reconcileSource + '\nthis.reconcile = reconcileMarketChangedProducts;', sandbox);
  return { reconcile: sandbox.reconcile, fullFetches };
}

test('vendor activation rebuilds marketplace snapshot when eligible offers increase with old timestamps', async () => {
  const previous = { offerCount: 20, latestOfferUpdatedAt: '2026-12-05T18:00:00.000Z' };
  // The newly eligible vendor's existing listing is older than the previous
  // cursor, so the changed-row query returns no IDs despite the count increase.
  const current = { offerCount: 21, latestOfferUpdatedAt: previous.latestOfferUpdatedAt };
  const harness = createHarness([]);
  const result = await harness.reconcile(previous, ['cached-card'], current);
  assert.deepEqual(result.items, ['authoritative']);
  assert.equal(result.authoritative, true);
  assert.deepEqual(harness.fullFetches, [current]);
});

test('unchanged offer count with no changed rows preserves the cached marketplace order', async () => {
  const freshness = { offerCount: 20, latestOfferUpdatedAt: '2026-12-05T18:00:00.000Z' };
  const cached = ['card-b', 'card-a'];
  const harness = createHarness([]);
  const result = await harness.reconcile(freshness, cached, freshness);
  assert.deepEqual(result.items, cached);
  assert.equal(result.changed, false);
  assert.equal(harness.fullFetches.length, 0);
});
