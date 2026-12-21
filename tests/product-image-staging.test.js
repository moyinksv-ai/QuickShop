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
    client: () => { throw new Error('product image selection must not upload directly to Supabase'); },
    compressImage: async file => ({ size: 4096, type: 'image/jpeg', sourceName: file.name }),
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
    Promise
  };
  sandbox.window.URL = sandbox.URL;
  const start = source.indexOf('  async function uploadImageToSlot(file, slot) {');
  const end = source.indexOf('\n  function initImageUploadHandler()', start);
  assert.ok(start >= 0 && end > start, 'product image staging function should exist');
  vm.runInNewContext(source.slice(start, end) + '\nthis.uploadImageToSlot = uploadImageToSlot;', sandbox);
  return { run: sandbox.uploadImageToSlot, events, pendingImages, previewUrls };
}

for (const isOnline of [true, false]) {
  test('product image selection is staged in IndexedDB before sync (' + (isOnline ? 'online' : 'offline') + ')', async () => {
    const harness = buildHarness(isOnline);
    const result = await harness.run({ name: 'phone-photo.png', size: 2048, type: 'image/png' }, 'img1');

    assert.ok(result && result.localImageRef);
    assert.equal(result.url, 'blob:local-preview-phone-photo.png');
    assert.equal(harness.pendingImages.length, 1);
    assert.equal(harness.pendingImages[0].userId, 'vendor-42');
    assert.equal(harness.pendingImages[0].contentType, 'image/jpeg');
    assert.equal(harness.pendingImages[0].blob.type, 'image/jpeg');
    assert.equal(harness.previewUrls[result.localImageRef], result.url);
    assert.ok(harness.events.some(event => event[0] === 'uploading' && event[2] === false));
    assert.ok(!harness.events.some(event => event[0] === 'error'));
  });
}
