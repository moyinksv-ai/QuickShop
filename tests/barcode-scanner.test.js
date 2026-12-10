'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const inventorySource = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');

function makeHarness({ products = [], native = true } = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="barcodeScannerModal" style="display:none"><div class="modal">
      <video id="barcodeVideo"></video><div id="barcodeResult"></div>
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
  const events = { toasts: [], stoppedTracks: 0, resetCount: 0, nativeDetectCount: 0, zxingCallback: null };
  const track = { stop() { events.stoppedTracks += 1; }, getCapabilities() { return {}; } };
  const stream = { getTracks() { return [track]; }, getVideoTracks() { return [track]; } };
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => stream }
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
        return [{ rawValue: '6154000071165', format: 'ean_13' }];
      }
    };
  }
  window.ZXing = {
    BarcodeFormat: { EAN_13: 1, EAN_8: 2, UPC_A: 3, UPC_E: 4, CODE_128: 5, CODE_39: 6 },
    DecodeHintType: { POSSIBLE_FORMATS: 1, TRY_HARDER: 2 },
    BrowserMultiFormatReader: class {
      reset() { events.resetCount += 1; }
      decodeFromStream(receivedStream, receivedVideo, callback) {
        assert.equal(receivedStream, stream);
        assert.equal(receivedVideo, video);
        events.zxingCallback = callback;
        return Promise.resolve();
      }
    }
  };
  window.eval(inventorySource);
  window.__QS_INVENTORY.initAll();
  return { dom, window, events, stream };
}

const tick = ms => new Promise(resolve => setTimeout(resolve, ms));

test('native barcode reads enter the Add Product form exactly once', async () => {
  const h = makeHarness();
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

test('browsers without native BarcodeDetector use ZXing on the acquired stream', async () => {
  const h = makeHarness({ native: false });
  await h.window.__QS_INVENTORY.startScanner('form');
  assert.equal(typeof h.events.zxingCallback, 'function');
  h.events.zxingCallback({ getText: () => '6154000071165' }, null);
  assert.equal(h.window.document.getElementById('invBarcode').value, '6154000071165');
  assert.equal(h.events.stoppedTracks, 1);
  h.dom.window.close();
});
