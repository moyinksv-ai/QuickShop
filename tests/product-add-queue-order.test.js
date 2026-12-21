'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const inventorySource = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');
const helperStart = inventorySource.indexOf('async function queueProductMutationBeforeApply');
const helperEnd = inventorySource.indexOf('function clearAddForm', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'durable product queue helper must exist');
const helperSource = inventorySource.slice(helperStart, helperEnd);

function makeQueueHarness(addPendingChange) {
  const events = [];
  let currentUser = { id: 'vendor-1' };
  const sandbox = {
    user: () => currentUser,
    window: { qsdb: { addPendingChange: async action => {
      events.push(['queue', action.type, action.item.id]);
      return addPendingChange ? addPendingChange(action) : 'queue-action-1';
    } } },
    events
  };
  vm.runInNewContext(helperSource + '\nthis.queueBeforeApply = queueProductMutationBeforeApply;', sandbox);
  return { queue: sandbox.queueBeforeApply, events, setUser: user => { currentUser = user; } };
}

test('new product mutation is applied only after its durable queue transaction succeeds', async () => {
  const harness = makeQueueHarness();
  const id = await harness.queue('addProduct', { id: 'product-1' }, () => harness.events.push(['mutate', 'product-1']), 'vendor-1');
  assert.equal(id, 'queue-action-1');
  assert.deepEqual(harness.events, [
    ['queue', 'addProduct', 'product-1'],
    ['mutate', 'product-1']
  ]);
});

test('failed product queue write leaves the local mutation untouched', async () => {
  const harness = makeQueueHarness(() => null);
  let mutated = false;
  await assert.rejects(
    harness.queue('addProduct', { id: 'product-2' }, () => { mutated = true; }, 'vendor-1'),
    /not persisted to the offline sync queue/
  );
  assert.equal(mutated, false);
  assert.equal(harness.events.length, 1);
  assert.equal(harness.events[0][0], 'queue');
});

test('queue rejection does not run the local mutation callback', async () => {
  const harness = makeQueueHarness(() => { throw new Error('IndexedDB unavailable'); });
  let mutated = false;
  await assert.rejects(
    harness.queue('addProduct', { id: 'product-3' }, () => { mutated = true; }, 'vendor-1'),
    /IndexedDB unavailable/
  );
  assert.equal(mutated, false);
});

test('a local apply failure is marked as occurring after the durable queue commit', async () => {
  const harness = makeQueueHarness();
  await assert.rejects(
    harness.queue('updateProduct', { id: 'product-4' }, () => { throw new Error('local update failed'); }, 'vendor-1'),
    error => error.message === 'local update failed' && error.queueCommitted === true
  );
});

test('the Add Product submit handler delegates both add and edit mutations through the queue-first helper', () => {
  const start = inventorySource.indexOf("addProductBtn.addEventListener('click'");
  const end = inventorySource.indexOf('if (cancelProductBtn)', start);
  assert.ok(start >= 0 && end > start, 'Add Product submit handler must exist');
  const handler = inventorySource.slice(start, end);
  const queue = handler.indexOf('await queueProductMutationBeforeApply');
  assert.ok(queue >= 0);
  assert.ok(handler.indexOf('app().addProduct(product)') > queue);
  assert.ok(handler.indexOf('app().updateProduct(editingId') > queue);
});

test('product queue refuses to apply a mutation after the signed-in account changes', async () => {
  const harness = makeQueueHarness();
  harness.setUser({ id: 'vendor-2' });
  let mutated = false;
  await assert.rejects(
    harness.queue('addProduct', { id: 'product-5' }, () => { mutated = true; }, 'vendor-1'),
    /signed-in account changed/
  );
  assert.equal(mutated, false);
  assert.equal(harness.events.length, 0, 'no product action should be queued for the wrong account');
});
