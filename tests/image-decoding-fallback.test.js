'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'appss.js'), 'utf8');

function buildImageHarness(options = {}) {
  const events = [];
  class FakeImage {
    constructor() {
      this.naturalWidth = 1600;
      this.naturalHeight = 900;
    }
    set src(value) {
      events.push(['image-src', value.startsWith('blob:') ? 'blob' : 'data']);
      queueMicrotask(() => {
        if (value.startsWith('blob:')) {
          if (this.onerror) this.onerror(new Error('Blob URL decoder failed'));
          return;
        }
        if (options.invalidDataUrl || options.dataUrlFails) {
          if (this.onerror) this.onerror(new Error('Data URL decoder failed'));
          return;
        }
        if (this.onload) this.onload();
      });
    }
  }

  class FakeFileReader {
    readAsDataURL(file) {
      events.push(['file-reader', file.name, file.type]);
      queueMicrotask(() => {
        this.result = options.invalidDataUrl
          ? 'data:application/octet-stream;base64,AA=='
          : (file.type === 'image/jpeg' ? 'data:image/jpeg;base64,AA==' : 'data:image/png;base64,AA==');
        if (this.onload) this.onload({ target: { result: this.result } });
      });
    }
  }

  const fakeUrl = {
    createObjectURL() { return 'blob:quickshop-selected-image'; },
    revokeObjectURL() { events.push(['revoke-object-url']); }
  };
  const sandbox = {
    window: { URL: fakeUrl },
    URL: fakeUrl,
    Image: FakeImage,
    FileReader: FakeFileReader,
    Blob,
    createImageBitmap: () => {
      events.push(['bitmap-decode']);
      return Promise.reject(new Error('Bitmap decoder unavailable for this provider File'));
    },
    document: {
      createElement(name) {
        assert.equal(name, 'canvas');
        return {
          width: 0,
          height: 0,
          getContext() { return { drawImage() { events.push(['draw-image']); } }; },
          toBlob(callback, type, quality) {
            events.push(['canvas-to-blob', type, quality]);
            callback({ size: 1024, type: 'image/jpeg' });
          }
        };
      }
    }
  };
  const start = appSource.indexOf('  function compressImage(file, maxWidth = 1024, quality = 0.7) {');
  const end = appSource.indexOf('\n  const getSupabase', start);
  assert.ok(start >= 0 && end > start, 'compressImage function should be present');
  vm.runInNewContext(appSource.slice(start, end) + '\nthis.compressImage = compressImage;', sandbox);
  return { compressImage: sandbox.compressImage, events };
}

test('image preparation falls back to FileReader when Android Blob URL decoding fails', async () => {
  const harness = buildImageHarness();
  const file = { name: 'phone-photo', size: 2048, type: 'application/octet-stream' };
  const blob = await harness.compressImage(file);

  assert.equal(blob.type, 'image/jpeg');
  assert.equal(blob.size, 1024);
  assert.ok(harness.events.some(event => event[0] === 'file-reader' && event[2] === 'image/jpeg'), 'generic provider MIME should be normalized only for decoding');
  assert.ok(harness.events.some(event => event[0] === 'draw-image'), 'decoded fallback image should reach canvas');
  assert.ok(harness.events.some(event => event[0] === 'canvas-to-blob' && event[1] === 'image/jpeg'));
});

test('image preparation rejects unreadable non-image bytes without attempting upload', async () => {
  const harness = buildImageHarness({ invalidDataUrl: true });
  await assert.rejects(
    harness.compressImage({ name: 'not-an-image', size: 20, type: 'application/octet-stream' }),
    /did not contain readable image data/
  );
  assert.ok(harness.events.some(event => event[0] === 'file-reader'));
  assert.ok(!harness.events.some(event => event[0] === 'canvas-to-blob'));
});
