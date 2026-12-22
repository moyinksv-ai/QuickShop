'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const syncSource = fs.readFileSync(path.join(__dirname, '..', 'indexeddb_sync.js'), 'utf8');
const inventorySource = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function makeDb(initialQueue, initialImages) {
  const queue = initialQueue.map(clone);
  const images = initialImages.map(clone);
  const db = {
    transaction(names, mode) {
      assert.equal(mode, 'readwrite');
      assert.ok(names.includes('pending_sync'));
      assert.ok(names.includes('pending_images'));
      const tx = {
        objectStore(name) {
          if (name === 'pending_sync') return {
            getAll() {
              const req = {};
              queueMicrotask(() => {
                req.result = queue.map(clone);
                if (req.onsuccess) req.onsuccess();
                queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete(); });
              });
              return req;
            },
            put(action) {
              const index = queue.findIndex(row => row.id === action.id);
              if (index >= 0) queue[index] = clone(action);
              else queue.push(clone(action));
              return {};
            }
          };
          if (name === 'pending_images') return {
            delete(id) {
              const index = images.findIndex(row => row.id === id);
              if (index >= 0) images.splice(index, 1);
              return {};
            }
          };
          throw new Error('Unexpected object store: ' + name);
        },
        abort() {
          if (tx.onabort) tx.onabort({ target: { error: new Error('aborted') } });
        }
      };
      return tx;
    }
  };
  return { db, queue, images };
}

function loadHandoff(harness) {
  const start = syncSource.indexOf('async function finalizePendingImageHandoff(');
  const end = syncSource.indexOf('\n  async function getAllPendingImages()', start);
  assert.ok(start >= 0 && end > start, 'the production handoff helper must exist');
  const sandbox = {
    STORE_NAME: 'pending_sync',
    IMAGE_STORE_NAME: 'pending_images',
    getDb: async () => harness.db,
    Promise, Object, Array, String
  };
  vm.runInNewContext(syncSource.slice(start, end) + '\nthis.handoff = finalizePendingImageHandoff;', sandbox);
  return sandbox.handoff;
}

test('confirmed upload rebases every queued same-owner product edit before deleting the Blob', async () => {
  const harness = makeDb([
    {
      id: 10, userId: 'vendor-a', type: 'updateProduct',
      item: {
        id: 'product-1', price: 20, image: 'blob:staged',
        image2: 'https://cdn.example/second.jpg',
        localImageRefs: { img1: 'image-ref-1', img2: 'image-ref-2' },
        supersededLocalImageRefs: ['image-ref-1', 'older-ref']
      }
    },
    {
      id: 11, userId: 'vendor-a', type: 'updateProduct',
      item: { id: 'product-1', price: 25, localImageRefs: { img1: 'image-ref-1' } }
    }
  ], [{ id: 'image-ref-1', blob: 'binary' }, { id: 'image-ref-2', blob: 'other' }]);

  const result = await loadHandoff(harness)(
    'vendor-a', 'product-1', 'image-ref-1', 'https://cdn.example/durable.jpg'
  );

  assert.equal(result.rewritten, 2);
  assert.equal(result.cleared, true, 'the uploaded Blob can be deleted once its own references are rewritten');
  for (const row of harness.queue) {
    assert.equal(row.item.image, 'https://cdn.example/durable.jpg');
    assert.equal(row.item.localImageRefs && row.item.localImageRefs.img1, null);
    assert.ok(!((row.item.supersededLocalImageRefs || []).includes('image-ref-1')));
  }
  assert.ok(harness.images.some(row => row.id === 'image-ref-1') === false);
  assert.ok(harness.images.some(row => row.id === 'image-ref-2'));
});

test('a staged Blob still referenced by another account or product is retained', async () => {
  const harness = makeDb([
    { id: 1, userId: 'vendor-a', type: 'updateProduct', item: { id: 'product-1', localImageRefs: { img1: 'shared-ref' } } },
    { id: 2, userId: 'vendor-b', type: 'updateProduct', item: { id: 'product-1', localImageRefs: { img1: 'shared-ref' } } },
    { id: 3, userId: 'vendor-a', type: 'updateProduct', item: { id: 'product-2', localImageRefs: { img2: 'shared-ref' } } }
  ], [{ id: 'shared-ref', blob: 'binary' }]);

  const result = await loadHandoff(harness)(
    'vendor-a', 'product-1', 'shared-ref', 'https://cdn.example/durable.jpg'
  );

  assert.equal(result.rewritten, 1);
  assert.equal(result.cleared, false);
  assert.equal(harness.images.length, 1);
  assert.equal(harness.queue[1].item.localImageRefs.img1, 'shared-ref');
  assert.equal(harness.queue[2].item.localImageRefs.img2, 'shared-ref');
});

test('superseded-only references are removed and the unreferenced Blob is deleted', async () => {
  const harness = makeDb([
    { id: 4, userId: 'vendor-a', type: 'updateProduct', item: { id: 'product-1', supersededLocalImageRefs: ['old-ref'] } }
  ], [{ id: 'old-ref', blob: 'binary' }]);

  const result = await loadHandoff(harness)('vendor-a', 'product-1', 'old-ref', null);

  assert.equal(result.rewritten, 1);
  assert.equal(result.cleared, true);
  assert.deepEqual(harness.queue[0].item.supersededLocalImageRefs, []);
  assert.equal(harness.images.length, 0);
});

test('live product state is rebased only when its slot still points at the completed upload', () => {
  const start = inventorySource.indexOf('window.__QS_REBASE_PENDING_PRODUCT_IMAGE = function');
  const end = inventorySource.indexOf('\n  };', start) + '\n  };'.length;
  assert.ok(start >= 0 && end > start, 'production local-state handoff callback must exist');
  const current = {
    id: 'product-1', image: 'blob:old', image2: 'blob:new',
    localImageRefs: { img1: 'old-ref', img2: 'new-ref' }
  };
  const sandbox = {
    window: {},
    state: () => ({ products: [current] }),
    app: () => ({ updateProduct: (id, patch) => Object.assign(current, patch) }),
    Object, Array, String
  };
  vm.runInNewContext(inventorySource.slice(start, end), sandbox);
  sandbox.window.__QS_REBASE_PENDING_PRODUCT_IMAGE(
    'product-1', ['old-ref'], { img1: 'https://cdn.example/old.jpg', img2: 'https://cdn.example/new.jpg' }
  );
  assert.equal(current.image, 'https://cdn.example/old.jpg');
  assert.equal(current.image2, 'blob:new', 'a newer image selection must not be overwritten');
  assert.equal(current.localImageRefs.img1, null);
  assert.equal(current.localImageRefs.img2, 'new-ref');
});
