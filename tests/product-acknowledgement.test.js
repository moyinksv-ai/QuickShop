'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'indexeddb_sync.js'), 'utf8');

function loadCollector() {
  const start = source.indexOf('function collectConfirmedProductApplications(');
  const end = source.indexOf('\n\n  // A product upsert can finish', start);
  assert.ok(start >= 0 && end > start, 'production applied-only acknowledgement helper must exist');
  const sandbox = { Array, String };
  vm.runInNewContext(source.slice(start, end) + '\nthis.collect = collectConfirmedProductApplications;', sandbox);
  return sandbox.collect;
}

test('mixed applied and rejected product rows acknowledge and patch only the applied row', () => {
  const collect = loadCollector();
  const rows = [
    { id: 'product-good', name: 'Confirmed' },
    { id: 'product-rejected', name: 'Rejected' },
    { id: 'product-omitted', name: 'No result' }
  ];
  const actionIds = [101, 102, 103];
  const result = collect(rows, actionIds, [
    { id: 'product-good', status: 'applied' },
    { id: 'product-rejected', status: 'rejected' }
  ], {});

  assert.equal(result.rows.length, 1);
  assert.equal(result.rows[0].id, 'product-good');
  assert.deepEqual(Array.from(result.actionIds), [101]);
  assert.deepEqual(Array.from(result.doneActionIds), [101]);
});

test('a rejected newest coalesced edit does not acknowledge older superseded siblings', () => {
  const collect = loadCollector();
  const result = collect(
    [{ id: 'product-1', name: 'newest local version' }],
    [209],
    [{ id: 'product-1', status: 'rejected' }],
    { 'product-1': [207, 208] }
  );

  assert.deepEqual(Array.from(result.rows), []);
  assert.deepEqual(Array.from(result.actionIds), []);
  assert.deepEqual(Array.from(result.doneActionIds), []);
});

test('a transient failure or missing RPC result cannot acknowledge any product action', () => {
  const collect = loadCollector();
  const rows = [{ id: 'product-1' }, { id: 'product-2' }];
  const result = collect(rows, [301, 302], [], {});
  assert.deepEqual(Array.from(result.rows), []);
  assert.deepEqual(Array.from(result.doneActionIds), []);
});

test('superseded siblings are acknowledged only alongside their confirmed replacement', () => {
  const collect = loadCollector();
  const result = collect(
    [{ id: 'product-1', name: 'latest' }, { id: 'product-2', name: 'second' }],
    [401, 402],
    [{ id: 'product-1', status: 'applied' }, { id: 'product-2', status: 'rejected' }],
    { 'product-1': [399, 400], 'product-2': [398] }
  );

  assert.deepEqual(Array.from(result.doneActionIds), [401, 399, 400]);
  assert.deepEqual(Array.from(result.rows.map(row => row.id)), ['product-1']);
});
