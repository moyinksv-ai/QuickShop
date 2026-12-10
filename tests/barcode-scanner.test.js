'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const inventorySource = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');

function makeHarness({ products = [], native = true, torch = false, torchByStream = null, rejectTorch = false, detectBarcode = true, deferPermission = false } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="barcodeScannerModal" style="display:none"><div class="modal">
      <video id="barcodeVideo"></video><div id="barcodeResult"></div>
      <button id="barcodeTorchBtn" style="display:none" aria-pressed="false"></button>
      <button id="barcodeUseBtn"></button><button id="barcodeCancelBtn"></button>
    </div></div>
    <div id="smartScannerModal" style="display:none" aria-hidden="true"><div class="modal">
      <h3 id="smartModalTitle"></h3><div id="smartModalItem"></div><div id="smartModalStock"></div>
      <button id="smartModalSellBtn"></button><button id="smartModalRestockBtn"></button>
      <button id="smartModalAddBtn" style="display:none"></button><button id="smartModalCancel"></button>
    </div></div>
    <div id="addProductWorkspace" style="display:none" aria-hidden="true">
      <div id="addProductWorkspaceContent"></div><button id="closeAddProductWorkspaceBtn"></button>
      <div id="addProductWorkspaceTitle"></div><div id="addProductDraftPrompt"></div>
      <div id="addProductDraftSaved"></div>
    </div>
    <div id="addFormMount"><form id="addForm">
      <input id="invName"><input id="invBarcode"><input id="invPrice"><input id="invCost">
      <input id="invQty"><select id="invCategory"></select><textarea id="invDesc"></textarea>
      <button id="addProductBtn"></button><button id="cancelProductBtn"></button>
      <img id="invImgPreviewImg"><img id="invImgPreviewImg2">
    </form></div>
  </body></html>`, { url: 'https://quickshop.example/vendor', runScripts: 'outside-only' });
  const { window } = dom;
  const events = {
    toasts: [], stoppedTracks: 0, resetCount: 0, nativeDetectCount: 0,
    zxingCallback: null, getUserMediaCount: 0, torchConstraints: []
  };
  const streams = [];
  function createStream() {
    const index = streams.length;
    const supportsTorch = Array.isArray(torchByStream) ? !!torchByStream[index] : torch;
    const track = {
      torchOn: false,
      stop() { events.stoppedTracks += 1; this.stopped = true; },
      getCapabilities() { return supportsTorch ? { torch: true } : {}; },
      async applyConstraints(constraints) {
        const advanced = constraints && constraints.advanced || [];
        const torchSetting = advanced.find(item => Object.prototype.hasOwnProperty.call(item, 'torch'));
        if (torchSetting) {
          events.torchConstraints.push(torchSetting.torch);
          if (rejectTorch) throw new Error('Torch constraint rejected');
          this.torchOn = torchSetting.torch;
        }
      }
    };
    const stream = { getTracks() { return [track]; }, getVideoTracks() { return [track]; } };
    streams.push(stream);
    return stream;
  }
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: () => {
      events.getUserMediaCount += 1;
      if (deferPermission) return new Promise(resolve => { events.resolvePermission = () => resolve(createStream()); });
      return Promise.resolve(createStream());
    } }
  });
  const video = window.document.getElementById('barcodeVideo');
  Object.defineProperty(video, 'readyState', { configurable: true, value: 4 });
  Object.defineProperty(video, 'videoWidth', { configurable: true, value: 640 });
  video.play = () => Promise.resolve();
  video.pause = () => {};
  window.matchMedia = () => ({ matches: false });
  window.scrollTo = () => {};
  window.__QS_APP = {
    getState() { return { products, categories: ['Others'] }; },
    toast(message, type) { events.toasts.push({ message, type }); },
    errlog() {},
    createModalCloseButton() { return null; }
  };
  if (native) {
    window.BarcodeDetector = class {
      static async getSupportedFormats() {
        return ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf'];
      }
      async detect() {
        events.nativeDetectCount += 1;
        return detectBarcode ? [{ rawValue: '6154000071165', format: 'ean_13' }] : [];
      }
    };
  }
  window.ZXing = {
    BarcodeFormat: { EAN_13: 1, EAN_8: 2, UPC_A: 3, UPC_E: 4, CODE_128: 5, CODE_39: 6 },
    DecodeHintType: { POSSIBLE_FORMATS: 1, TRY_HARDER: 2 },
    BrowserMultiFormatReader: class {
      reset() { events.resetCount += 1; }
      decodeFromStream(receivedStream, receivedVideo, callback) {
        assert.equal(receivedStream, streams[streams.length - 1]);
        assert.equal(receivedVideo, video);
        events.zxingCallback = callback;
        return Promise.resolve();
      }
    }
  };
  window.eval(inventorySource);
  window.__QS_INVENTORY.initAll();
  return {
    dom, window, events,
    get stream() { return streams[0]; },
    get streams() { return streams; },
    get track() { return streams[0] && streams[0].getVideoTracks()[0]; }
  };
}

const tick = ms => new Promise(resolve => setTimeout(resolve, ms));

test('native barcode reads enter the Add Product form exactly once', async () => {
  const h = makeHarness({ torch: true });
  await h.window.__QS_INVENTORY.startScanner('form');
  await tick(25);
  assert.equal(h.window.document.getElementById('invBarcode').value, '6154000071165');
  assert.ok(h.events.nativeDetectCount >= 1);
  assert.equal(h.events.stoppedTracks, 1);
  assert.ok(h.events.toasts.some(item => item.message.includes('Barcode added')));
  h.dom.window.close();
});

test('ordinary Add Product scan refuses an already-saved barcode and names the existing product', async () => {
  const h = makeHarness({ products: [{ id: 'p1', name: 'Cocoa Drink', barcode: '6154000071165', qty: 8 }] });
  await h.window.__QS_INVENTORY.startScanner('form');
  await tick(25);
  assert.equal(h.window.document.getElementById('invBarcode').value, '');
  assert.ok(h.events.toasts.some(item =>
    item.message.includes('already saved') && item.message.includes('Cocoa Drink')
  ));
  assert.equal(h.events.stoppedTracks, 1);
  h.dom.window.close();
});

test('smart scan of an unknown barcode waits for explicit Add product action', async () => {
  const h = makeHarness();
  await h.window.__QS_INVENTORY.startScanner('smart');
  await tick(25);
  const modal = h.window.document.getElementById('smartScannerModal');
  const add = h.window.document.getElementById('smartModalAddBtn');
  assert.equal(modal.style.display, 'flex');
  assert.equal(h.window.document.getElementById('smartModalTitle').textContent, 'Product not found');
  assert.equal(h.window.document.getElementById('smartModalItem').textContent, 'Barcode: 6154000071165');
  assert.equal(add.style.display, '');
  assert.equal(h.window.document.getElementById('addProductWorkspace').style.display, 'none');
  add.click();
  assert.equal(h.window.document.getElementById('addProductWorkspace').style.display, 'flex');
  assert.equal(h.window.document.getElementById('invBarcode').value, '6154000071165');
  h.dom.window.close();
});

test('smart scan of a saved barcode preserves Sell and Restock actions', async () => {
  const h = makeHarness({ products: [{ id: 'p1', name: 'Cocoa Drink', barcode: '6154000071165', qty: 8 }] });
  await h.window.__QS_INVENTORY.startScanner('smart');
  await tick(25);
  assert.equal(h.window.document.getElementById('smartModalTitle').textContent, 'Product Found');
  assert.equal(h.window.document.getElementById('smartModalSellBtn').style.display, '');
  assert.equal(h.window.document.getElementById('smartModalRestockBtn').style.display, '');
  assert.equal(h.window.document.getElementById('smartModalAddBtn').style.display, 'none');
  h.dom.window.close();
});

test('ZXing fallback continues to scan with torch capability both present and absent', async () => {
  for (const torch of [true, false]) {
    const h = makeHarness({ native: false, torch });
    await h.window.__QS_INVENTORY.startScanner('form');
    const button = h.window.document.getElementById('barcodeTorchBtn');
    assert.equal(button.style.display === 'none', !torch);
    assert.equal(typeof h.events.zxingCallback, 'function');
    h.events.zxingCallback({ getText: () => '6154000071165' }, null);
    assert.equal(h.window.document.getElementById('invBarcode').value, '6154000071165');
    assert.equal(h.events.stoppedTracks, 1);
    h.dom.window.close();
  }
});

test('supported flashlight toggles on and off without replacing or stopping the active camera stream', async () => {
  const h = makeHarness({ torch: true, detectBarcode: false });
  await h.window.__QS_INVENTORY.startScanner('form');
  const button = h.window.document.getElementById('barcodeTorchBtn');
  assert.notEqual(button.style.display, 'none');
  assert.equal(button.textContent, 'Flashlight: Off');
  assert.equal(button.getAttribute('aria-pressed'), 'false');

  button.click();
  await tick(0);
  assert.deepEqual(h.events.torchConstraints, [true]);
  assert.equal(h.track.torchOn, true);
  assert.equal(button.textContent, 'Flashlight: On');
  assert.equal(button.getAttribute('aria-pressed'), 'true');
  assert.equal(h.events.getUserMediaCount, 1);
  assert.equal(h.events.stoppedTracks, 0);

  button.click();
  await tick(0);
  assert.deepEqual(h.events.torchConstraints, [true, false]);
  assert.equal(h.track.torchOn, false);
  assert.equal(button.textContent, 'Flashlight: Off');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(h.events.getUserMediaCount, 1);
  assert.equal(h.events.stoppedTracks, 0);
  h.window.document.getElementById('barcodeCancelBtn').click();
  h.dom.window.close();
});

test('camera without torch capability hides the flashlight control and applies no torch constraint', async () => {
  const h = makeHarness({ torch: false, detectBarcode: false });
  await h.window.__QS_INVENTORY.startScanner('form');
  const button = h.window.document.getElementById('barcodeTorchBtn');
  assert.equal(button.style.display, 'none');
  button.click();
  await tick(0);
  assert.deepEqual(h.events.torchConstraints, []);
  assert.equal(h.events.stoppedTracks, 0);
  h.window.document.getElementById('barcodeCancelBtn').click();
  h.dom.window.close();
});

test('rejected flashlight constraints notify the vendor without stopping scanning or claiming the torch is on', async () => {
  const h = makeHarness({ torch: true, rejectTorch: true, detectBarcode: false });
  await h.window.__QS_INVENTORY.startScanner('form');
  const button = h.window.document.getElementById('barcodeTorchBtn');
  button.click();
  await tick(0);
  assert.equal(h.events.torchConstraints[0], true);
  assert.equal(h.track.torchOn, false);
  assert.equal(button.textContent, 'Flashlight: Off');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.ok(h.events.toasts.some(item => item.message.includes('Could not turn on the flashlight')));
  assert.equal(h.events.stoppedTracks, 0);
  assert.equal(h.events.getUserMediaCount, 1);
  h.window.document.getElementById('barcodeCancelBtn').click();
  h.dom.window.close();
});

test('closing with flashlight on requests torch-off, stops the track, and reopening re-detects capabilities without stale state', async () => {
  const h = makeHarness({ torchByStream: [true, false], detectBarcode: false });
  await h.window.__QS_INVENTORY.startScanner('form');
  const button = h.window.document.getElementById('barcodeTorchBtn');
  assert.notEqual(button.style.display, 'none');
  button.click();
  await tick(0);
  assert.equal(h.track.torchOn, true);

  h.window.document.getElementById('barcodeCancelBtn').click();
  await tick(0);
  assert.equal(h.events.stoppedTracks, 1);
  assert.deepEqual(h.events.torchConstraints, [true, false]);
  assert.equal(button.style.display, 'none');
  assert.equal(button.textContent, 'Flashlight: Off');

  await h.window.__QS_INVENTORY.startScanner('form');
  assert.equal(h.events.getUserMediaCount, 2);
  assert.equal(button.style.display, 'none');
  assert.equal(button.getAttribute('aria-pressed'), 'false');
  assert.equal(h.events.stoppedTracks, 1);
  h.window.document.getElementById('barcodeCancelBtn').click();
  h.dom.window.close();
});

test('cancelling while camera permission is pending stops a late stream and does not start decoding', async () => {
  const h = makeHarness({ torch: true, detectBarcode: false, deferPermission: true });
  const startup = h.window.__QS_INVENTORY.startScanner('form');
  await tick(0);
  assert.equal(h.events.getUserMediaCount, 1);
  h.window.document.getElementById('barcodeCancelBtn').click();
  h.events.resolvePermission();
  await startup;
  assert.equal(h.events.stoppedTracks, 1);
  assert.equal(h.events.nativeDetectCount, 0);
  assert.equal(h.window.document.getElementById('barcodeScannerModal').style.display, 'none');
  assert.equal(h.window.document.getElementById('barcodeTorchBtn').style.display, 'none');
  h.dom.window.close();
});
