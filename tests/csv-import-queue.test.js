'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const inventorySource = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');
const syncSource = fs.readFileSync(path.join(__dirname, '..', 'indexeddb_sync.js'), 'utf8');

function extractBetween(source, startMarker, endMarker, label) {
  const start = source.indexOf(startMarker);
  const end = source.indexOf(endMarker, start + startMarker.length);
  assert.ok(start >= 0 && end > start, label + ' source boundaries must exist');
  return source.slice(start, end);
}

const batchHelperSource = extractBetween(
  inventorySource,
  '  async function queueProductBatchMutationBeforeApply(',
  '  function clearAddForm(preservePendingImages = false)',
  'CSV batch queue helper'
);
const validationSource = extractBetween(
  inventorySource,
  '  function validateCsvImportRows(',
  '  const CSV_ROW_LIMIT = 500;',
  'CSV row validator'
);

function makeBatchHelperHarness(addPendingChanges, owner) {
  const events = [];
  const account = owner || { id: 'vendor-123' };
  const context = {
    user: () => account,
    window: { qsdb: { addPendingChanges: async actions => {
      events.push(['queue', actions.map(action => action.item.id)]);
      return addPendingChanges ? addPendingChanges(actions) : actions.map((_, i) => i + 1);
    } } },
    events,
    Array,
    Error
  };
  vm.createContext(context);
  vm.runInContext(batchHelperSource + '\nthis.queueBatch = queueProductBatchMutationBeforeApply;', context);
  return { queue: context.queueBatch, events, context, account };
}

test('CSV product batch is applied only after the complete durable queue commit', async () => {
  const harness = makeBatchHelperHarness();
  const products = [{ id: 'csv-1' }, { id: 'csv-2' }];
  const result = await harness.queue(products, () => harness.events.push(['apply', products.length]), 'vendor-123');
  assert.deepEqual(Array.from(result), [1, 2]);
  assert.deepEqual(harness.events, [
    ['queue', ['csv-1', 'csv-2']],
    ['apply', 2]
  ]);
});

test('failed atomic queue write leaves every CSV product unapplied and safe to retry', async () => {
  const harness = makeBatchHelperHarness(() => Promise.reject(new Error('QuotaExceededError')));
  let applied = false;
  await assert.rejects(harness.queue([{ id: 'csv-1' }, { id: 'csv-2' }], () => { applied = true; }, 'vendor-123'), /QuotaExceededError/);
  assert.equal(applied, false);
  assert.equal(harness.events.length, 1);
});

test('an incomplete batch queue response cannot apply products', async () => {
  const harness = makeBatchHelperHarness(() => Promise.resolve([1]));
  let applied = false;
  await assert.rejects(
    harness.queue([{ id: 'csv-1' }, { id: 'csv-2' }], () => { applied = true; }, 'vendor-123'),
    error => error.queueCommitted === true && /could not be verified/.test(error.message)
  );
  assert.equal(applied, false);
});

test('a local apply error is marked as occurring after the entire queue batch committed', async () => {
  const harness = makeBatchHelperHarness();
  await assert.rejects(
    harness.queue([{ id: 'csv-1' }], () => { throw new Error('local apply failed'); }, 'vendor-123'),
    error => error.message === 'local apply failed' && error.queueCommitted === true &&
      Array.from(error.queuedActionIds).length === 1
  );
});

test('CSV batch is not queued or applied when the selected vendor account changed before import', async () => {
  const owner = { id: 'vendor-456' };
  const harness = makeBatchHelperHarness();
  harness.account.id = owner.id;
  let applied = false;
  await assert.rejects(
    harness.queue([{ id: 'csv-1' }], () => { applied = true; }, 'vendor-123'),
    /signed-in account changed/
  );
  assert.equal(applied, false);
  assert.equal(harness.events.length, 0);
});

test('CSV batch queued for one vendor is never applied to local state after an account switch', async () => {
  const owner = { id: 'vendor-123' };
  const harness = makeBatchHelperHarness(async actions => {
    owner.id = 'vendor-456';
    return actions.map((_, index) => index + 1);
  }, owner);
  let applied = false;
  await assert.rejects(
    harness.queue([{ id: 'csv-1' }], () => { applied = true; }, 'vendor-123'),
    error => error.queueCommitted === true && /account changed after the product batch was queued/.test(error.message)
  );
  assert.equal(applied, false);
});

test('CSV preview rejects existing and same-file duplicate barcodes', () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(validationSource + '\nthis.validate = validateCsvImportRows;', context);
  const result = context.validate([
    { productname: 'First valid', price: '100', cost: '20', stock: '4', barcode: '222' },
    { name: 'Same file duplicate', price: '120', cost: '30', stock: '2', barcode: '222' },
    { name: 'Already in catalogue', price: '80', cost: '10', stock: '1', barcode: '111' },
    { name: 'No barcode', price: '50', cost: '', stock: '0', barcode: '' }
  ], [{ id: 'existing', barcode: '111' }]);
  const plain = JSON.parse(JSON.stringify(result));
  assert.equal(plain.validRows.length, 2);
  assert.equal(plain.previewRows[1].status, '⚠ Barcode exists');
  assert.equal(plain.previewRows[2].status, '⚠ Barcode exists');
  assert.equal(plain.validRows[0].barcode, '222');
  assert.equal(plain.validRows[1].barcode, '');
});

test('CSV preview rejects non-finite prices and invalid cost or stock instead of sanitising them to zero', () => {
  const context = {};
  vm.createContext(context);
  vm.runInContext(validationSource + '\nthis.validate = validateCsvImportRows;', context);
  const result = context.validate([
    { name: 'Bad price', price: 'not-a-number', cost: '0', stock: '1' },
    { name: 'Infinite price', price: 'Infinity', cost: '0', stock: '1' },
    { name: 'Bad cost', price: '10', cost: 'bad', stock: '1' },
    { name: 'Negative cost', price: '10', cost: '-1', stock: '1' },
    { name: 'Bad stock', price: '10', cost: '0', stock: 'bad' },
    { name: 'Negative stock', price: '10', cost: '0', stock: '-1' },
    { name: 'Fractional stock', price: '10', cost: '0', stock: '1.5' },
    { name: 'Trailing price text', price: '10abc', cost: '0', stock: '1' },
    { name: 'Valid defaults', price: '10', cost: '', stock: '' }
  ], []);
  const plain = JSON.parse(JSON.stringify(result));
  assert.equal(plain.validRows.length, 1);
  assert.equal(plain.validRows[0].cost, 0);
  assert.equal(plain.validRows[0].qty, 0);
  assert.deepEqual(plain.previewRows.slice(0, 8).map(row => row.valid), [false, false, false, false, false, false, false, false]);
});

function makeFakeDb(failAt, throwAt) {
  const persisted = [];
  let transactionCount = 0;
  let requestIndex = 0;
  let nextId = 1;
  const db = {
    transaction() {
      transactionCount += 1;
      const staged = [];
      let aborted = false;
      const tx = {
        error: null,
        objectStore() {
          return {
            add(action) {
              const index = requestIndex++;
              if (index === throwAt) throw new Error('DataCloneError');
              const request = { result: nextId++ };
              queueMicrotask(() => {
                if (aborted) return;
                if (index === failAt) {
                  const error = new Error('IndexedDB quota failure');
                  request.onerror && request.onerror({ target: { error } });
                  tx.error = error;
                  aborted = true;
                  tx.onerror && tx.onerror({ target: tx });
                  tx.onabort && tx.onabort({ target: tx });
                  return;
                }
                staged.push(action);
                request.onsuccess && request.onsuccess({ target: request });
              });
              return request;
            }
          };
        },
        abort() {
          if (aborted) return;
          aborted = true;
          tx.error = new Error('Transaction aborted');
          queueMicrotask(() => tx.onabort && tx.onabort({ target: tx }));
        }
      };
      setTimeout(() => {
        if (aborted) return;
        persisted.push(...staged);
        tx.oncomplete && tx.oncomplete({ target: tx });
      }, 0);
      return tx;
    }
  };
  return { db, persisted, get transactionCount() { return transactionCount; } };
}

function makeQueueApiHarness(failAt, syncing, throwAt) {
  const fake = makeFakeDb(failAt, throwAt);
  const context = {
    STORE_NAME: 'pending_sync',
    pendingQueueWriteCount: 0,
    isSyncing: !!syncing,
    syncAgainRequested: false,
    navigator: { onLine: true },
    getQueueOwnerId: () => 'vendor-123',
    validateAction: action => action && action.type === 'addProduct' &&
      action.item && typeof action.item.id === 'string' ? null : 'invalid action',
    getDb: async () => fake.db,
    finishPendingQueueWrite() { context.pendingQueueWriteCount -= 1; },
    warn() {},
    schedulePendingSync() { context.scheduledSyncs = (context.scheduledSyncs || 0) + 1; },
    console: { error() {} }
  };
  vm.createContext(context);
  const start = syncSource.indexOf('    addPendingChanges: async function (actions) {');
  const end = syncSource.indexOf('\n    addPendingChange: async function (action) {', start);
  assert.ok(start >= 0 && end > start, 'atomic addPendingChanges API must exist');
  let method = syncSource.slice(start, end).trim();
  method = method.replace(/^addPendingChanges: async function \(actions\) \{/, 'async function addPendingChanges(actions) {');
  if (method.endsWith(',')) method = method.slice(0, -1);
  vm.runInContext(method + '\nthis.addPendingChanges = addPendingChanges;', context);
  return { context, fake };
}

test('IndexedDB batch API commits all actions in one transaction, binds one owner, and schedules one sync', async () => {
  const h = makeQueueApiHarness(null, true);
  const ids = await h.context.addPendingChanges([
    { type: 'addProduct', item: { id: 'csv-1' } },
    { type: 'addProduct', item: { id: 'csv-2' } }
  ]);
  assert.deepEqual(Array.from(ids), [1, 2]);
  assert.equal(h.fake.transactionCount, 1);
  assert.deepEqual(h.fake.persisted.map(action => action.item.id), ['csv-1', 'csv-2']);
  assert.deepEqual(h.fake.persisted.map(action => action.userId), ['vendor-123', 'vendor-123']);
  assert.equal(h.context.scheduledSyncs, 1);
  assert.equal(h.context.syncAgainRequested, true);
  assert.equal(h.context.pendingQueueWriteCount, 0);
});

test('IndexedDB batch transaction abort leaves no partial queue entries and schedules no sync', async () => {
  const h = makeQueueApiHarness(1, false);
  await assert.rejects(
    h.context.addPendingChanges([
      { type: 'addProduct', item: { id: 'csv-1' } },
      { type: 'addProduct', item: { id: 'csv-2' } },
      { type: 'addProduct', item: { id: 'csv-3' } }
    ]),
    /IndexedDB quota failure/
  );
  assert.equal(h.fake.transactionCount, 1);
  assert.equal(h.fake.persisted.length, 0);
  assert.equal(h.context.scheduledSyncs || 0, 0);
  assert.equal(h.context.pendingQueueWriteCount, 0);
});

test('IndexedDB batch API aborts all writes after a synchronous request construction error', async () => {
  const h = makeQueueApiHarness(null, false, 1);
  await assert.rejects(
    h.context.addPendingChanges([
      { type: 'addProduct', item: { id: 'csv-1' } },
      { type: 'addProduct', item: { id: 'csv-2' } }
    ]),
    /DataCloneError/
  );
  assert.equal(h.fake.persisted.length, 0);
  assert.equal(h.context.scheduledSyncs || 0, 0);
  assert.equal(h.context.pendingQueueWriteCount, 0);
});

test('batch queue write is visible to the stable-snapshot barrier before IndexedDB open resolves', async () => {
  const h = makeQueueApiHarness(null, false);
  let resolveDb;
  h.context.getDb = () => new Promise(resolve => { resolveDb = resolve; });
  const pending = h.context.addPendingChanges([{ type: 'addProduct', item: { id: 'csv-1' } }]);
  assert.equal(h.context.pendingQueueWriteCount, 1);
  resolveDb(h.fake.db);
  await pending;
  assert.equal(h.context.pendingQueueWriteCount, 0);
});

test('a post-commit scheduler error does not strand the durable queue write barrier', async () => {
  const h = makeQueueApiHarness(null, false);
  h.context.schedulePendingSync = () => { throw new Error('timer unavailable'); };
  const ids = await h.context.addPendingChanges([{ type: 'addProduct', item: { id: 'csv-1' } }]);
  assert.equal(Array.from(ids).length, 1);
  assert.equal(h.fake.persisted.length, 1);
  assert.equal(h.context.pendingQueueWriteCount, 0);
});

test('IndexedDB batch API validates every action before opening a transaction', async () => {
  const h = makeQueueApiHarness(null, false);
  await assert.rejects(
    h.context.addPendingChanges([
      { type: 'addProduct', item: { id: 'csv-1' } },
      { type: 'invalid', item: { id: 'csv-2' } }
    ]),
    /Batch action 2 is invalid/
  );
  assert.equal(h.fake.transactionCount, 0);
  assert.equal(h.fake.persisted.length, 0);
  assert.equal(h.context.pendingQueueWriteCount, 0);
});

test('CSV import handler uses prepared stable IDs and one atomic queue batch before local mutation', () => {
  const start = inventorySource.indexOf("importBtn.addEventListener('click', async function () {");
  const end = inventorySource.indexOf('backdrop.onclick', start);
  assert.ok(start >= 0 && end > start, 'CSV import handler must exist');
  const handler = inventorySource.slice(start, end);
  assert.match(handler, /await queueProductBatchMutationBeforeApply\(batchProducts/);
  assert.ok(handler.indexOf('queueProductBatchMutationBeforeApply') < handler.indexOf('app().importProduct'));
  assert.doesNotMatch(handler, /addPendingChange\(/);
  assert.match(handler, /e\.queueCommitted/);
  assert.match(handler, /activeOwnerId !== preparedProductsOwnerId/);
  assert.match(handler, /preparedProductsOwnerId\);/);
  assert.match(inventorySource, /const fileOwnerId = fileOwner && fileOwner\.id/);
  assert.match(inventorySource, /preparedProducts = parsedRows\.map/);
  assert.doesNotMatch(handler, /uid\(\)/, 'retry must reuse the same prepared product IDs');
});

test('CSV queue and importer assets are delivered together by a new app-shell cache without purging image or marketplace caches', () => {
  const swSource = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  assert.match(swSource, /var CACHE_NAME\s*=\s*'qs-v2\.1\.17'/);
  assert.match(swSource, /var IMAGE_CACHE\s*=\s*'qs-images-v4\.0'/);
  assert.match(swSource, /var MARKET_CACHE\s*=\s*'qs-market-v2\.1'/);
  const dynamicStart = swSource.indexOf('var UPDATE_DYNAMIC_ASSETS = [');
  const dynamicEnd = swSource.indexOf('];', dynamicStart);
  const dynamicAssets = swSource.slice(dynamicStart, dynamicEnd);
  assert.match(dynamicAssets, /'indexeddb_sync\.js'/);
  assert.match(dynamicAssets, /'inventory\.js'/);
});
