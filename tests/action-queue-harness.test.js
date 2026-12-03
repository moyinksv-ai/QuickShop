'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const appSource = fs.readFileSync(path.join(root, 'appss.js'), 'utf8');
const syncSource = fs.readFileSync(path.join(root, 'indexeddb_sync.js'), 'utf8');

function declaration(name, nextName) {
  const start = appSource.indexOf('async function ' + name + '(');
  const end = nextName
    ? appSource.indexOf('async function ' + nextName + '(', start + 1)
    : appSource.indexOf('\n\n  // ═', start);
  assert.ok(start >= 0 && end > start, 'function ' + name + ' must be present');
  return appSource.slice(start, end).trim();
}

const UUID = '8d9f4b7a-22e1-4e2a-9c8b-6d31e1c0f123';

function harness(queueImpl) {
  const queued = [];
  const notices = [];
  const product = { id: 'p-1', name: 'Rice', qty: 10, price: 100, cost: 70 };
  const state = { products: [product], sales: [], changes: [] };
  const context = {
    state,
    window: {
      __QS_APP: { getUser: () => ({ id: 'vendor-test-uuid' }) },
      qsdb: {
        addPendingChange: async action => {
          const storedAction = Object.assign({}, action);
          const owner = context.window.__QS_APP.getUser();
          if (owner && owner.id) storedAction.userId = String(owner.id);
          queued.push(storedAction);
          if (queueImpl) return queueImpl(storedAction);
          return queued.length;
        }
      },
      n: value => Number(value || 0)
    },
    noteUid: () => UUID,
    uid: () => 'sale-id-1',
    Date,
    Number,
    Math,
    Object,
    Array,
    toast: (message, type) => notices.push({ message, type }),
    errlog: () => {},
    addActivityLog: () => {},
    renderInventory: () => {},
    renderProducts: () => {},
    renderDashboard: () => {},
    _scheduleLocalPersist: () => {},
    saveState: async () => {},
    fmt: value => String(value)
  };
  context.enqueueRequiredAction = vm.runInNewContext(
    '(' + declaration('enqueueRequiredAction', 'doAddStock') + ')', context
  );
  return { context, state, product, queued, notices };
}

test('restock is queued once with UUID before local quantity changes', async () => {
  const h = harness();
  const action = vm.runInNewContext('(' + declaration('doAddStock', 'doSell') + ')', h.context);
  await action('p-1', 3);
  assert.equal(h.queued.length, 1);
  assert.equal(h.queued[0].type, 'addStock');
  assert.equal(h.queued[0].userId, 'vendor-test-uuid');
  assert.equal(h.queued[0].item.productId, 'p-1');
  assert.equal(h.queued[0].item.qty, 3);
  assert.match(h.queued[0].item.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(h.product.qty, 13);
  assert.equal(h.state.changes.length, 1);
});

test('restock queue failure does not mutate local stock or claim success', async () => {
  const h = harness(() => { throw new Error('IndexedDB unavailable'); });
  const action = vm.runInNewContext('(' + declaration('doAddStock', 'doSell') + ')', h.context);
  await action('p-1', 3);
  assert.equal(h.product.qty, 10);
  assert.equal(h.state.changes.length, 0);
  assert.equal(h.notices.at(-1).type, 'error');
});

test('sale is queued once with UUID before local sale and stock mutation', async () => {
  const h = harness();
  const action = vm.runInNewContext('(' + declaration('doSell', 'undoLastFor') + ')', h.context);
  await action('p-1', 2, 'cash');
  assert.equal(h.queued.length, 1);
  assert.equal(h.queued[0].type, 'addSale');
  assert.equal(h.queued[0].userId, 'vendor-test-uuid');
  assert.equal(h.queued[0].item.id, 'sale-id-1');
  assert.match(h.queued[0].item.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(h.product.qty, 8);
  assert.equal(h.state.sales.length, 1);
  assert.equal(h.state.changes.length, 1);
});

test('sale queue failure leaves stock and sales unchanged', async () => {
  const h = harness(() => { throw new Error('IndexedDB unavailable'); });
  const action = vm.runInNewContext('(' + declaration('doSell', 'undoLastFor') + ')', h.context);
  await action('p-1', 2, 'cash');
  assert.equal(h.product.qty, 10);
  assert.equal(h.state.sales.length, 0);
  assert.equal(h.state.changes.length, 0);
  assert.equal(h.notices.at(-1).type, 'error');
});

test('undo restock queues one UUID reversal before applying local reversal', async () => {
  const h = harness();
  h.product.qty = 13;
  h.state.changes.push({ type: 'add', productId: 'p-1', qty: 3, ts: Date.now() });
  const action = vm.runInNewContext('(' + declaration('undoLastFor', null) + ')', h.context);
  await action('p-1');
  assert.equal(h.queued.length, 1);
  assert.equal(h.queued[0].type, 'adjustStock');
  assert.equal(h.queued[0].userId, 'vendor-test-uuid');
  assert.equal(h.queued[0].item.qty, -3);
  assert.match(h.queued[0].item.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(h.product.qty, 10);
  assert.equal(h.state.changes.length, 0);
});

test('undo sale queues one UUID removal before restoring local stock', async () => {
  const h = harness();
  h.product.qty = 8;
  const sale = { id: 'sale-id-1', productId: 'p-1', qty: 2, ts: Date.now(), price: 100 };
  h.state.sales.push(sale);
  h.state.changes.push({ type: 'sell', productId: 'p-1', qty: 2, ts: sale.ts });
  const action = vm.runInNewContext('(' + declaration('undoLastFor', null) + ')', h.context);
  await action('p-1');
  assert.equal(h.queued.length, 1);
  assert.equal(h.queued[0].type, 'removeSale');
  assert.equal(h.queued[0].userId, 'vendor-test-uuid');
  assert.equal(h.queued[0].item.id, 'sale-id-1');
  assert.match(h.queued[0].item.requestId, /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.equal(h.product.qty, 10);
  assert.equal(h.state.sales.length, 0);
});

test('sale, restock and undo no longer reference the out-of-scope app() helper', () => {
  assert.doesNotMatch(appSource, /app\(\)\.newRequestId/);
  assert.match(appSource, /function noteUid\(\)/);
});

test('IndexedDB queue stamps newly queued actions with the authenticated account owner', () => {
  assert.match(syncSource, /var app = window\.__QS_APP;/);
  assert.match(syncSource, /if \(ownerId\) storedAction\.userId = ownerId;/);
  assert.match(syncSource, /var storedAction = Object\.assign\(\{\}, action\);/);
});
