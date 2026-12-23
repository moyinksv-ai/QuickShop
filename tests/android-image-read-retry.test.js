'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const inventorySource = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');
const helperStart = inventorySource.indexOf('async function readImageBlobWithRetry');
const helperEnd = inventorySource.indexOf('async function uploadImageToSlot', helperStart);
assert.ok(helperStart >= 0 && helperEnd > helperStart, 'image read retry helper must be present');
const helperSource = inventorySource.slice(helperStart, helperEnd);

function makeHarness(readOutcomes, options = {}) {
  let reads = 0;
  let selectionCurrent = true;
  class FakeFileReader {
    readAsArrayBuffer() {
      const outcome = readOutcomes[Math.min(reads, readOutcomes.length - 1)];
      reads += 1;
      queueMicrotask(() => {
        if (outcome === 'success') {
          this.result = new ArrayBuffer(8);
          this.onload();
        } else {
          this.error = new Error('simulated file read failure');
          this.error.name = outcome;
          this.onerror();
        }
      });
    }
  }
  const sandbox = {
    FileReader: FakeFileReader,
    Blob,
    ArrayBuffer,
    setTimeout(callback) {
      if (options.changeSelectionDuringDelay) selectionCurrent = false;
      queueMicrotask(callback);
      return 1;
    },
    isCurrentImageSelection() { return selectionCurrent; }
  };
  vm.runInNewContext(
    helperSource + '\nthis.readImageBlobWithRetry = readImageBlobWithRetry;',
    sandbox
  );
  return {
    read: file => sandbox.readImageBlobWithRetry(file, { slot: 'img1' }),
    get reads() { return reads; }
  };
}

const file = { type: 'image/png', size: 128, name: 'private-filename.png' };

test('transient Android NotReadableError is retried and returns one stable in-memory Blob', async () => {
  const harness = makeHarness(['NotReadableError', 'success']);
  const blob = await harness.read(file);
  assert.equal(harness.reads, 2);
  assert.equal(blob.size, 8);
  assert.equal(blob.type, 'image/png');
});

test('persistent Android NotReadableError stops after the initial read and two bounded retries', async () => {
  const harness = makeHarness(['NotReadableError']);
  await assert.rejects(harness.read(file), error => {
    assert.equal(error.name, 'ImageFileReadError');
    assert.match(error.message, /QS_IMAGE_READ_NOTREADABLEERROR/);
    return true;
  });
  assert.equal(harness.reads, 3);
});

test('selection changes during the retry delay cancel further reads', async () => {
  const harness = makeHarness(['NotReadableError', 'success'], { changeSelectionDuringDelay: true });
  assert.equal(await harness.read(file), null);
  assert.equal(harness.reads, 1);
});

test('non-transient file read errors are not retried', async () => {
  const harness = makeHarness(['SecurityError', 'success']);
  await assert.rejects(harness.read(file), /QS_IMAGE_READ_SECURITYERROR/);
  assert.equal(harness.reads, 1);
});
