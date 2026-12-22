'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'indexeddb_sync.js'), 'utf8');

function loadRebaseHarness(pendingRows) {
  const writes = [];
  const deleteActions = pendingRows
    .filter(row => row.userId === 'vendor-a' && row.type === 'removeProduct')
    .map(row => ({ id: row.id, type: row.type, item: { ...row.item } }));
  const start = source.indexOf('async function rebaseQueuedProductActionsAfterApply(');
  const end = source.indexOf('\n\n  // Coalesce manual and automatic callers', start);
  assert.ok(start >= 0 && end > start, 'production queued-action rebase helper must exist');
  const sandbox = {
    getStablePendingActions: async userId => pendingRows.filter(row => row.userId === userId),
    window: { qsdb: { setPendingExpectedUpdatedAt: async (id, value) => {
      writes.push({ id, value });
      return true;
    } } },
    Set, Number, String, Object
  };
  vm.runInNewContext(source.slice(start, end) + '\nthis.rebase = rebaseQueuedProductActionsAfterApply;', sandbox);
  return { rebase: sandbox.rebase, writes, deleteActions };
}

test('a delete queued while an add RPC is in flight is rebased to the committed server version', async () => {
  const serverMs = 1766400000000;
  const harness = loadRebaseHarness([
    { id: 41, userId: 'vendor-a', type: 'removeProduct', item: { id: 'product-1', expectedUpdatedAt: null } }
  ]);
  await harness.rebase('vendor-a', 'product-1', 40, serverMs, harness.deleteActions, () => {});
  assert.deepEqual(harness.writes, [{ id: 41, value: serverMs }]);
  assert.equal(harness.deleteActions[0].item.expectedUpdatedAt, serverMs);
});

test('a delete queued while an edit RPC is in flight is rebased to the returned version', async () => {
  const serverMs = 1766400001234;
  const harness = loadRebaseHarness([
    { id: 52, userId: 'vendor-a', type: 'removeProduct', item: { id: 'product-2', expectedUpdatedAt: 1766300000000 } }
  ]);
  await harness.rebase('vendor-a', 'product-2', 50, serverMs, harness.deleteActions, () => {});
  assert.equal(harness.writes.length, 1);
  assert.equal(harness.writes[0].id, 52);
  assert.equal(harness.writes[0].value, serverMs);
  assert.equal(harness.deleteActions[0].item.expectedUpdatedAt, serverMs);
});

test('a follow-up edit queued during an in-flight product RPC is also rebased', async () => {
  const serverMs = 1766400004567;
  const harness = loadRebaseHarness([
    { id: 62, userId: 'vendor-a', type: 'updateProduct', item: { id: 'product-3', expectedUpdatedAt: null } }
  ]);
  await harness.rebase('vendor-a', 'product-3', 61, serverMs, harness.deleteActions, () => {});
  assert.deepEqual(harness.writes, [{ id: 62, value: serverMs }]);
});

test('queued actions belonging to another vendor are never rebased', async () => {
  const harness = loadRebaseHarness([
    { id: 72, userId: 'vendor-b', type: 'removeProduct', item: { id: 'product-4' } }
  ]);
  await harness.rebase('vendor-a', 'product-4', 71, 1766400007890, harness.deleteActions, () => {});
  assert.equal(harness.writes.length, 0);
});
