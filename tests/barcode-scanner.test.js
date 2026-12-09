'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const inventorySource = fs.readFileSync(path.join(__dirname, '..', 'inventory.js'), 'utf8');

function makeScannerHarness(options = {}) {
  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="barcodeScannerModal" style="display:none">
      <div class="modal">
        <video id="barcodeVideo"></video>
        <div id="barcodeResult"></div>
        <button id="barcodeUseBtn"></button>
        <button id="barcodeCancelBtn"></button>
      </div>
    </div>
  </body></html>`, { url: 'https://quickshop.example/vendor', runScripts: 'outside-only' });
  const { window } = dom;
  window.isSecureContext = true;
  const events = { toasts: [], errors: [], stoppedTracks: 0, resets: 0 };
  const track = {
    stop() { events.stoppedTracks += 1; }
  };
  const stream = {
    getTracks() { return [track]; },
    getVideoTracks() { return [track]; }
  };
  const reader = {
    callback: null,
    reset() { events.resets += 1; },
    decodeFromStream(receivedStream, video, callback) {
      assert.equal(receivedStream, stream);
      assert.equal(video, window.document.getElementById('barcodeVideo'));
      this.callback = callback;
      return options.decodeFromStream
        ? options.decodeFromStream(callback)
        : Promise.resolve();
    }
  };
  class NotFoundException extends window.Error {}
  class ChecksumException extends window.Error {}
  class FormatException extends window.Error {}

  window.ZXing = {
    BarcodeFormat: {
      EAN_13: 1, EAN_8: 2, UPC_A: 3, UPC_E: 4, CODE_128: 5,
      CODE_39: 6, CODE_93: 7, ITF: 8, CODABAR: 9
    },
    DecodeHintType: { POSSIBLE_FORMATS: 1, TRY_HARDER: 2 },
    BrowserMultiFormatReader: class {
      constructor() { return reader; }
    },
    NotFoundException,
    ChecksumException,
    FormatException
  };
  Object.defineProperty(window.navigator, 'mediaDevices', {
    configurable: true,
    value: { getUserMedia: async () => stream }
  });
  window.__QS_APP = {
    toast(message, type) { events.toasts.push({ message, type }); },
    errlog(...args) { events.errors.push(args); },
    createModalCloseButton() { return null; }
  };
  window.document.getElementById('barcodeVideo').pause = () => {};
  window.eval(inventorySource);

  return { dom, window, reader, stream, events };
}

test('barcode scanner ignores normal no-read errors but stops and reports unexpected decoder errors', async () => {
  const harness = makeScannerHarness();
  const { window, reader, events } = harness;

  await window.__QS_INVENTORY.startScanner('form');
  assert.equal(typeof reader.callback, 'function');

  reader.callback(null, new window.ZXing.NotFoundException('No barcode in this frame'));
  assert.equal(events.resets, 0, 'ordinary no-read frames must not stop the scanner');
  assert.equal(events.stoppedTracks, 0, 'ordinary no-read frames must keep the camera active');

  reader.callback(null, new Error('Canvas readback failed'));
  assert.equal(events.resets, 1, 'unexpected decoder failure must reset ZXing');
  assert.equal(events.stoppedTracks, 1, 'unexpected decoder failure must release the camera');
  assert.equal(window.document.getElementById('barcodeScannerModal').style.display, 'none');
  assert.ok(events.errors.some(args => String(args[0]).includes('Scanner decode loop stopped')));
  assert.ok(events.toasts.some(item => item.message.includes('Scanner encountered an error')));
  harness.dom.window.close();
});

test('barcode scanner startup times out and releases the stream if video never starts playing', async () => {
  const harness = makeScannerHarness({ decodeFromStream: () => new Promise(() => {}) });
  const { window, reader, events } = harness;

  window.setTimeout = callback => {
    Promise.resolve().then(callback);
    return 123;
  };
  window.clearTimeout = () => {};

  await window.__QS_INVENTORY.startScanner('form');

  assert.equal(events.resets, 1, 'timeout must reset the pending ZXing startup');
  assert.equal(events.stoppedTracks, 1, 'timeout must release the acquired camera stream');
  assert.ok(events.toasts.some(item => item.message.includes('did not start in time')));
  harness.dom.window.close();
});
