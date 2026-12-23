'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');

function buildHarness(isOnline) {
  const events = [];
  const pendingImages = [];
  const previewUrls = Object.create(null);
  const sandbox = {
    user: () => ({ id: 'vendor-42' }),
    isCurrentImageSelection: context => !!context && context.userId === 'vendor-42' && context.formSession === 1 && context.selectionGeneration === 1,
    _addProductFormSession: 1,
    _imageSlotGeneration: { img1: 1, img2: 1 },
    getEditingProductId: () => null,
    client: () => { throw new Error('product image selection must not upload directly to Supabase'); },
    compressImage: async file => ({ size: 4096, type: 'image/jpeg', sourceName: file.name || 'prepared-image' }),
    setSlotUploading: (slot, value) => events.push(['uploading', slot, value]),
    getEditingProductId: () => null,
    _pendingLocalImageRefs: { img1: null, img2: null },
    _pendingImagePreviewUrls: previewUrls,
    revokePendingImagePreview: ref => { delete previewUrls[ref]; },
    uid: () => 'stable-id',
    toast: (message, type) => events.push(['toast', message, type]),
    errlog: (...args) => events.push(['error', ...args]),
    navigator: { onLine: isOnline },
    window: {
      qsdb: {
        putPendingImage: async record => {
          pendingImages.push(record);
          return record.id;
        },
        clearPendingImage: async id => events.push(['clear', id])
      }
    },
    URL: { createObjectURL: blob => 'blob:local-preview-' + blob.sourceName },
    Date,
    Math,
    Promise,
    Blob,
    ArrayBuffer,
    FileReader: class {
      readAsArrayBuffer() {
        this.result = new ArrayBuffer(8);
        queueMicrotask(() => this.onload());
      }
    },
    setTimeout: callback => { queueMicrotask(callback); return 1; }
  };
  sandbox.window.URL = sandbox.URL;
  const start = source.indexOf('  async function readImageBlobWithRetry(file, context) {');
  const end = source.indexOf('\n  function initImageUploadHandler()', start);
  assert.ok(start >= 0 && end > start, 'product image staging function should exist');
  vm.runInNewContext(source.slice(start, end) + '\nthis.uploadImageToSlot = uploadImageToSlot;', sandbox);
  return { run: sandbox.uploadImageToSlot, events, pendingImages, previewUrls };
}

for (const isOnline of [true, false]) {
  test('product image selection is staged in IndexedDB before sync (' + (isOnline ? 'online' : 'offline') + ')', async () => {
    const harness = buildHarness(isOnline);
    const result = await harness.run({ name: 'phone-photo.png', size: 2048, type: 'image/png' }, 'img1', {
      slot: 'img1', userId: 'vendor-42', productId: '', formSession: 1, selectionGeneration: 1
    });

    assert.ok(result && result.localImageRef);
    assert.equal(result.url, 'blob:local-preview-prepared-image');
    assert.equal(harness.pendingImages.length, 1);
    assert.equal(harness.pendingImages[0].userId, 'vendor-42');
    assert.equal(harness.pendingImages[0].contentType, 'image/jpeg');
    assert.equal(harness.pendingImages[0].blob.type, 'image/jpeg');
    assert.equal(harness.previewUrls[result.localImageRef], result.url);
    assert.ok(harness.events.some(event => event[0] === 'uploading' && event[2] === false));
    assert.ok(!harness.events.some(event => event[0] === 'error'));
  });
}

test('stale image completions are rejected after form, slot, account, or product changes', () => {
  const helperStart = source.indexOf('function isCurrentImageSelection(context) {');
  const helperEnd = source.indexOf('\n  window.__QS_SYNCED_PRODUCT_IMAGES', helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, 'image selection ownership guard must exist');
  let activeUser = { id: 'vendor-42' };
  let formSession = 7;
  let editingProductId = null;
  const generations = { img1: 3, img2: 1 };
  const sandbox = {
    user: () => activeUser,
    getEditingProductId: () => editingProductId,
    _addProductFormSession: formSession,
    _imageSlotGeneration: generations
  };
  vm.runInNewContext(source.slice(helperStart, helperEnd) + '\nthis.isCurrent = isCurrentImageSelection;', sandbox);
  const context = {
    slot: 'img1', userId: 'vendor-42', productId: '',
    formSession: 7, selectionGeneration: 3
  };
  assert.equal(sandbox.isCurrent(context), true);
  generations.img1 += 1;
  assert.equal(sandbox.isCurrent(context), false, 'an older same-slot selection must not win');
  generations.img1 = 3;
  sandbox._addProductFormSession = 8;
  assert.equal(sandbox.isCurrent(context), false, 'a completion from a closed/reopened form must not attach');
  sandbox._addProductFormSession = 7;
  activeUser = { id: 'vendor-99' };
  assert.equal(sandbox.isCurrent(context), false, 'a staged image must remain bound to its originating account');
  activeUser = { id: 'vendor-42' };
  editingProductId = 'another-product';
  assert.equal(sandbox.isCurrent(context), false, 'a late completion must not cross-attach to another product');
});
