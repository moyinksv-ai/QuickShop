/* ═══════════════════════════════════════════════════════════════════════════
   QUICKSHOP — INVENTORY MODULE  (inventory.js)
   Owns: scanner, image upload, add/edit form, product list, CSV import.

   Talks to appss.js ONLY via window.__QS_APP:
     state, currentUser, getClient, saveState, toast, errlog, showConfirm,
     showLoading, addActivityLog, uid, renderProducts, renderDashboard,
     renderChips, openModalFor, compressImage, createModalBackdrop,
     createModalCloseButton, setEditingProductId, getEditingProductId

   Load order in index.html: appss.js (defer) → inventory.js (defer)
   ═══════════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  // ── Bridge helpers (always read lazily) ────────────────────────────────────
  function app()    { return window.__QS_APP || {}; }
  function state()  { return app().getState ? app().getState() : { products: [], categories: [], sales: [] }; }
  function user()   { return app().currentUser || null; }
  function client() { return app().getClient ? app().getClient() : null; }

  function toast(msg, type)        { if (app().toast)            app().toast(msg, type); }
  function errlog(...a)             { if (app().errlog)           app().errlog(...a); }
  function uid()                    { return app().uid ? app().uid() : crypto.randomUUID().replace(/-/g,'').slice(0,20); }
  function showLoading(v, t)        { if (app().showLoading)      app().showLoading(v, t); }
  function showConfirm(opts)        { return app().showConfirm ? app().showConfirm(opts) : Promise.resolve(false); }
  function addActivityLog(a, d)     { if (app().addActivityLog)   app().addActivityLog(a, d); }
  function saveState()              { return app().saveState ? app().saveState() : Promise.resolve(); }
  function renderProducts()         { if (app().renderProducts)   app().renderProducts(); }
  function renderDashboard()        { if (app().renderDashboard)  app().renderDashboard(); }
  function renderChips()            { if (app().renderChips)      app().renderChips(); }
  function openModalFor(m, id)      { if (app().openModalFor)     app().openModalFor(m, id); }
  function compressImage(f, w, q)   { return app().compressImage ? app().compressImage(f, w, q) : Promise.reject(new Error('compressImage not ready')); }
  function createModalBackdrop(id, z) { return app().createModalBackdrop ? app().createModalBackdrop(id, z) : null; }
  function createModalCloseButton(fn) { return app().createModalCloseButton ? app().createModalCloseButton(fn) : null; }

  function getEditingProductId()    { return app().getEditingProductId ? app().getEditingProductId() : null; }
  function setEditingProductId(v)   { if (app().setEditingProductId) app().setEditingProductId(v); }

  const $ = id => document.getElementById(id);
  let addWorkspaceScrollState = null;
  let addWorkspaceCloseTimer = null;

  function lockAddWorkspaceBackgroundScroll() {
    if (addWorkspaceScrollState) return;
    const body = document.body;
    const scrollY = window.scrollY || window.pageYOffset || document.documentElement.scrollTop || 0;
    addWorkspaceScrollState = {
      scrollY,
      position: body.style.position,
      top: body.style.top,
      left: body.style.left,
      right: body.style.right,
      width: body.style.width,
      overflow: body.style.overflow
    };
    body.style.position = 'fixed';
    body.style.top = '-' + scrollY + 'px';
    body.style.left = '0';
    body.style.right = '0';
    body.style.width = '100%';
    body.style.overflow = 'hidden';
  }

  function unlockAddWorkspaceBackgroundScroll() {
    if (!addWorkspaceScrollState) return;
    const saved = addWorkspaceScrollState;
    addWorkspaceScrollState = null;
    const body = document.body;
    body.style.position = saved.position;
    body.style.top = saved.top;
    body.style.left = saved.left;
    body.style.right = saved.right;
    body.style.width = saved.width;
    body.style.overflow = saved.overflow;
    window.scrollTo(0, saved.scrollY);
  }

  function selectedCanonicalId() {
    try {
      if (window.__QS_CANONICAL && typeof window.__QS_CANONICAL.getSelectedId === 'function') {
        var selected = window.__QS_CANONICAL.getSelectedId();
        return typeof selected === 'string' ? selected : null;
      }
    } catch (e) {
      errlog('selectedCanonicalId error', e);
    }
    return null;
  }

  // ── Scanner state ──────────────────────────────────────────────────────────
  let codeReader = null, videoStream = null, lastScannedBarcode = null;
  let scannerActive = false, scannerSession = 0, currentScanMode = 'form', smartScanProduct = null;
  let smartScanBarcode = null, nativeScanTimer = null;
  let scannerTorchTrack = null, scannerTorchSupported = false, scannerTorchOn = false, scannerTorchBusy = false;

  // ══════════════════════════════════════════════════════════════════════════
  // SCANNER
  // ══════════════════════════════════════════════════════════════════════════
  function stopScanner() {
    // Invalidate permission/startup promises and every outstanding decoder callback.
    scannerSession += 1;
    scannerActive = false;
    if (nativeScanTimer !== null) {
      clearTimeout(nativeScanTimer);
      nativeScanTimer = null;
    }
    try {
      if (codeReader && typeof codeReader.reset === 'function') codeReader.reset();
    } catch (e) { console.warn('stopScanner reset err', e); }
    codeReader = null;
    // Releasing the camera track also switches its torch off. Request torch-off
    // first when supported, but never delay camera cleanup on this optional API.
    if (scannerTorchSupported && scannerTorchTrack && typeof scannerTorchTrack.applyConstraints === 'function') {
      try {
        const torchOff = scannerTorchTrack.applyConstraints({ advanced: [{ torch: false }] });
        if (torchOff && typeof torchOff.catch === 'function') torchOff.catch(() => {});
      } catch (e) { /* Stopping the track below remains the authoritative cleanup. */ }
    }
    scannerTorchTrack = null;
    scannerTorchSupported = false;
    scannerTorchOn = false;
    scannerTorchBusy = false;
    updateScannerTorchButton();
    if (videoStream) {
      try { videoStream.getTracks().forEach(track => track.stop()); } catch (e) {}
      videoStream = null;
    }
    const video = $('barcodeVideo');
    if (video) {
      try { video.pause(); } catch (e) {}
      try { video.srcObject = null; } catch (e) {}
    }
    const modal = $('barcodeScannerModal');
    const result = $('barcodeResult');
    const useBtn = $('barcodeUseBtn');
    if (modal) modal.style.display = 'none';
    if (result) result.style.display = 'none';
    if (useBtn) useBtn.style.display = 'none';
    lastScannedBarcode = null;
  }

  function findProductByBarcode(barcode, excludeId) {
    const normalized = String(barcode || '').trim();
    if (!normalized) return null;
    return (state().products || []).find(product =>
      product && product.barcode &&
      String(product.barcode).trim() === normalized &&
      product.id !== excludeId
    ) || null;
  }

  function handleScanResult(result, session) {
    if (!scannerActive || session !== scannerSession || !result) return;
    const scannedStr = String(result.text || result.rawValue || '').trim();
    if (!scannedStr || scannedStr === lastScannedBarcode) return;
    // Lock the session before stopping either decoder; native + ZXing can never
    // route the same physical barcode into inventory twice.
    lastScannedBarcode = scannedStr;
    if (navigator.vibrate) {
      try { navigator.vibrate(100); } catch (e) {}
    }

    if (currentScanMode === 'form') {
      const duplicate = findProductByBarcode(scannedStr, getEditingProductId());
      stopScanner();
      if (duplicate) {
        toast('This barcode is already saved for "' + duplicate.name + '". Choose that product from your inventory instead.', 'warning');
        return;
      }
      const invBarcode = $('invBarcode');
      if (invBarcode) {
        invBarcode.value = scannedStr;
        invBarcode.focus();
        scheduleAddProductDraftSave();
      }
      toast('Barcode added to the product form.', 'success');
      return;
    }

    if (currentScanMode === 'smart') {
      stopScanner();
      const product = findProductByBarcode(scannedStr);
      if (product) {
        smartScanProduct = product;
        smartScanBarcode = null;
        const title = $('smartModalTitle');
        const item = $('smartModalItem');
        const stock = $('smartModalStock');
        const sell = $('smartModalSellBtn');
        const restock = $('smartModalRestockBtn');
        const add = $('smartModalAddBtn');
        if (title) title.textContent = 'Product Found';
        if (item) item.textContent = product.name;
        if (stock) stock.textContent = product.qty + ' in stock';
        if (sell) sell.style.display = '';
        if (restock) restock.style.display = '';
        if (add) add.style.display = 'none';
      } else {
        smartScanProduct = null;
        smartScanBarcode = scannedStr;
        const title = $('smartModalTitle');
        const item = $('smartModalItem');
        const stock = $('smartModalStock');
        const sell = $('smartModalSellBtn');
        const restock = $('smartModalRestockBtn');
        const add = $('smartModalAddBtn');
        if (title) title.textContent = 'Product not found';
        if (item) item.textContent = 'Barcode: ' + scannedStr;
        if (stock) stock.textContent = 'This barcode is not in your inventory yet.';
        if (sell) sell.style.display = 'none';
        if (restock) restock.style.display = 'none';
        if (add) add.style.display = '';
      }
      const modal = $('smartScannerModal');
      if (modal) {
        modal.style.display = 'flex';
        modal.setAttribute('aria-hidden', 'false');
        const modalEl = modal.querySelector('.modal');
        if (modalEl && !modalEl.querySelector('.modal-close-x')) {
          const closeBtn = createModalCloseButton(hideSmartModal);
          if (closeBtn) modalEl.insertBefore(closeBtn, modalEl.firstChild);
        }
      }
    }
  }

  function configureScannerFocus(stream) {
    try {
      const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
      if (!track || typeof track.getCapabilities !== 'function' ||
          typeof track.applyConstraints !== 'function') return;
      const capabilities = track.getCapabilities();
      if (capabilities && Array.isArray(capabilities.focusMode) &&
          capabilities.focusMode.includes('continuous')) {
        track.applyConstraints({ advanced: [{ focusMode: 'continuous' }] }).catch(() => {});
      }
    } catch (e) { /* Focus hints are optional and browser-specific. */ }
  }

  function updateScannerTorchButton() {
    const button = $('barcodeTorchBtn');
    if (!button) return;
    const visible = scannerActive && scannerTorchSupported;
    button.style.display = visible ? 'inline-flex' : 'none';
    button.disabled = !visible || scannerTorchBusy;
    button.textContent = scannerTorchOn ? 'Flashlight: On' : 'Flashlight: Off';
    button.setAttribute('aria-pressed', scannerTorchOn ? 'true' : 'false');
    button.setAttribute('aria-label', scannerTorchOn ? 'Turn flashlight off' : 'Turn flashlight on');
  }

  function configureScannerTorch(stream, session) {
    const track = stream && stream.getVideoTracks && stream.getVideoTracks()[0];
    let capabilities = null;
    try {
      if (track && typeof track.getCapabilities === 'function') capabilities = track.getCapabilities();
    } catch (e) { /* Some browsers expose a track but not camera capabilities. */ }

    scannerTorchTrack = track || null;
    scannerTorchSupported = !!(
      session === scannerSession &&
      scannerActive &&
      track &&
      capabilities &&
      capabilities.torch === true &&
      typeof track.applyConstraints === 'function'
    );
    // A new camera stream always starts with a fresh, known-off UI state.
    scannerTorchOn = false;
    scannerTorchBusy = false;
    updateScannerTorchButton();
  }

  async function toggleScannerTorch() {
    if (!scannerActive || !scannerTorchSupported || !scannerTorchTrack || scannerTorchBusy) return;
    const track = scannerTorchTrack;
    const session = scannerSession;
    const nextState = !scannerTorchOn;
    scannerTorchBusy = true;
    updateScannerTorchButton();

    try {
      await track.applyConstraints({ advanced: [{ torch: nextState }] });
      if (session !== scannerSession || !scannerActive || track !== scannerTorchTrack) return;
      scannerTorchOn = nextState;
    } catch (error) {
      if (session === scannerSession && scannerActive && track === scannerTorchTrack) {
        toast(nextState
          ? 'Could not turn on the flashlight. Scanning will continue.'
          : 'Could not turn off the flashlight. Scanning will continue.', 'warning');
      }
    } finally {
      if (session === scannerSession && scannerActive && track === scannerTorchTrack) {
        scannerTorchBusy = false;
        updateScannerTorchButton();
      }
    }
  }

  function isExpectedScannerDecodeError(error) {
    const zxing = window.ZXing || {};
    const expected = [zxing.NotFoundException, zxing.ChecksumException, zxing.FormatException];
    if (expected.some(Type => typeof Type === 'function' && error instanceof Type)) return true;
    const name = error && (error.name || (error.constructor && error.constructor.name));
    return ['NotFoundException', 'ChecksumException', 'FormatException'].includes(name);
  }

  async function startZxingFallback(stream, video, session) {
    if (session !== scannerSession || !scannerActive) return;
    if (!window.ZXing || typeof window.ZXing.BrowserMultiFormatReader !== 'function') {
      toast('Barcode scanning is not supported in this browser.', 'error');
      stopScanner();
      return;
    }
    const ZXing = window.ZXing;
    const hints = new Map();
    const formats = [
      ZXing.BarcodeFormat.EAN_13, ZXing.BarcodeFormat.EAN_8,
      ZXing.BarcodeFormat.CODE_128, ZXing.BarcodeFormat.CODE_39,
      ZXing.BarcodeFormat.UPC_A, ZXing.BarcodeFormat.UPC_E,
      ZXing.BarcodeFormat.CODE_93, ZXing.BarcodeFormat.ITF,
      ZXing.BarcodeFormat.CODABAR
    ].filter(format => format !== undefined);
    hints.set(ZXing.DecodeHintType.POSSIBLE_FORMATS, formats);
    if (ZXing.DecodeHintType.TRY_HARDER !== undefined) {
      hints.set(ZXing.DecodeHintType.TRY_HARDER, true);
    }
    const reader = new ZXing.BrowserMultiFormatReader(hints);
    codeReader = reader;
    if (typeof reader.decodeFromStream !== 'function') {
      toast('Barcode scanner could not start in this browser. Please update your browser.', 'error');
      stopScanner();
      return;
    }
    const callback = (result, error) => {
      if (session !== scannerSession || !scannerActive) return;
      if (result) {
        handleScanResult({ text: result.getText ? result.getText() : result.text }, session);
      } else if (error && !isExpectedScannerDecodeError(error)) {
        errlog('Scanner decode loop stopped:', error);
        toast('Scanner encountered an error and stopped. Close it and try again.', 'error');
        stopScanner();
      }
    };
    try {
      await reader.decodeFromStream(stream, video, callback);
    } catch (error) {
      if (session !== scannerSession || !scannerActive) return;
      errlog('Scanner startup failed:', error);
      toast('Could not start barcode decoding. Try again or use a supported browser.', 'error');
      stopScanner();
    }
  }

  async function startNativeDetector(video, session) {
    const Detector = window.BarcodeDetector;
    if (typeof Detector !== 'function') return false;
    const wanted = ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'code_93', 'itf', 'codabar'];
    let supported = wanted;
    try {
      if (typeof Detector.getSupportedFormats === 'function') {
        const available = await Detector.getSupportedFormats();
        supported = wanted.filter(format => available.includes(format));
      }
      if (!supported.length) return false;
      const detector = new Detector({ formats: supported });
      let inFlight = false;
      const probe = async () => {
        if (session !== scannerSession || !scannerActive) return;
        if (!inFlight && video.readyState >= 2 && video.videoWidth > 0) {
          inFlight = true;
          try {
            const hits = await detector.detect(video);
            if (session !== scannerSession || !scannerActive) return;
            if (hits && hits.length) {
              handleScanResult({ rawValue: hits[0].rawValue }, session);
              return;
            }
          } catch (error) {
            // A transient frame/canvas failure is not a reason to kill the camera.
          } finally {
            inFlight = false;
          }
        }
        if (session === scannerSession && scannerActive) {
          nativeScanTimer = setTimeout(probe, 140);
        }
      };
      probe();
      return true;
    } catch (error) {
      // Constructor/format support differs between browsers; use ZXing instead.
      return false;
    }
  }

  async function startScanner(mode = 'form') {
    if (scannerActive) return;
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      toast('Camera scanning is unavailable. Open QuickShop in Chrome or Safari over HTTPS.', 'error');
      return;
    }
    currentScanMode = mode;
    lastScannedBarcode = null;
    smartScanProduct = null;
    smartScanBarcode = null;
    scannerTorchTrack = null;
    scannerTorchSupported = false;
    scannerTorchOn = false;
    scannerTorchBusy = false;
    updateScannerTorchButton();
    const session = ++scannerSession;
    scannerActive = true;
    let stream = null;
    try {
      const modal = $('barcodeScannerModal');
      const video = $('barcodeVideo');
      if (!modal || !video) throw new Error('Scanner preview is unavailable.');
      modal.style.display = 'flex';
      const modalEl = modal.querySelector('.modal');
      if (modalEl && !modalEl.querySelector('.modal-close-x')) {
        const closeBtn = createModalCloseButton(stopScanner);
        if (closeBtn) modalEl.insertBefore(closeBtn, modalEl.firstChild);
      }
      const result = $('barcodeResult');
      const useBtn = $('barcodeUseBtn');
      if (result) result.style.display = 'none';
      if (useBtn) useBtn.style.display = 'none';
      video.setAttribute('autoplay', '');
      video.setAttribute('muted', '');
      video.setAttribute('playsinline', '');
      video.muted = true;
      video.playsInline = true;

      const constraints = {
        audio: false,
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1920 },
          height: { ideal: 1080 }
        }
      };
      try {
        stream = await navigator.mediaDevices.getUserMedia(constraints);
      } catch (error) {
        if (!error || !['OverconstrainedError', 'ConstraintNotSatisfiedError'].includes(error.name)) throw error;
        stream = await navigator.mediaDevices.getUserMedia({
          audio: false, video: { facingMode: { ideal: 'environment' } }
        });
      }
      if (session !== scannerSession || !scannerActive) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      videoStream = stream;
      video.srcObject = stream;
      await video.play().catch(() => {});
      if (session !== scannerSession || !scannerActive) return;
      configureScannerFocus(stream);
      configureScannerTorch(stream, session);

      // Use the browser's native decoder when it supports retail formats.
      // ZXing remains the compatibility fallback (notably for iOS Safari).
      const nativeStarted = await startNativeDetector(video, session);
      if (!nativeStarted && session === scannerSession && scannerActive) {
        await startZxingFallback(stream, video, session);
      }
    } catch (error) {
      if (stream && stream !== videoStream) {
        try { stream.getTracks().forEach(track => track.stop()); } catch (e) {}
      }
      if (session !== scannerSession || !scannerActive) return;
      errlog('Scanner error:', error);
      const name = error && error.name;
      const message = name === 'NotAllowedError'
        ? 'Camera access was blocked. Allow camera access in your browser settings and try again.'
        : name === 'NotFoundError'
          ? 'No camera was found on this device.'
          : 'Could not start the camera. Check camera permission and try again.';
      toast(message, 'error');
      stopScanner();
    }
  }

  function initBarcodeScannerHandlers() {
    const primaryScanBtn = $('primaryScanBtn');
    if (primaryScanBtn) primaryScanBtn.addEventListener('click', () => startScanner('smart'));
    const scanBarcodeBtn = $('scanBarcodeBtn');
    if (scanBarcodeBtn) scanBarcodeBtn.addEventListener('click', () => startScanner('form'));
    const cancelBtn = $('barcodeCancelBtn');
    if (cancelBtn) cancelBtn.addEventListener('click', stopScanner);
    const torchBtn = $('barcodeTorchBtn');
    if (torchBtn) torchBtn.addEventListener('click', toggleScannerTorch);
    const useBtn = $('barcodeUseBtn');
    if (useBtn) useBtn.addEventListener('click', function () {
      const field = $('invBarcode');
      if (lastScannedBarcode && field) field.value = lastScannedBarcode;
      stopScanner();
    });
    const modal = $('barcodeScannerModal');
    if (modal) modal.addEventListener('click', event => {
      if (event.target && event.target.id === 'barcodeScannerModal') stopScanner();
    });
    window.addEventListener('pagehide', stopScanner);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && scannerActive) stopScanner();
    });
  }

  function hideSmartModal() {
    const modal = $('smartScannerModal');
    if (modal) {
      modal.style.display = 'none';
      modal.setAttribute('aria-hidden', 'true');
    }
    smartScanProduct = null;
    smartScanBarcode = null;
  }

  function initSmartScannerHandlers() {
    const cancel = $('smartModalCancel');
    if (cancel) cancel.addEventListener('click', hideSmartModal);
    const sell = $('smartModalSellBtn');
    if (sell) sell.addEventListener('click', () => {
      if (!smartScanProduct) return;
      const id = smartScanProduct.id;
      hideSmartModal();
      openModalFor('sell', id);
    });
    const restock = $('smartModalRestockBtn');
    if (restock) restock.addEventListener('click', () => {
      if (!smartScanProduct) return;
      const id = smartScanProduct.id;
      hideSmartModal();
      openModalFor('add', id);
    });
    const add = $('smartModalAddBtn');
    if (add) add.addEventListener('click', () => {
      const barcode = smartScanBarcode;
      if (!barcode) return;
      hideSmartModal();
      showAddForm();
      const field = $('invBarcode');
      if (field) {
        field.value = barcode;
        scheduleAddProductDraftSave();
      }
      setTimeout(() => {
        const name = $('invName');
        if (name) name.focus();
      }, 220);
    });
    const modal = $('smartScannerModal');
    if (modal) modal.addEventListener('click', event => {
      if (event.target && event.target.id === 'smartScannerModal') hideSmartModal();
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // IMAGE UPLOAD
  // ══════════════════════════════════════════════════════════════════════════
  function clearInvImage(preservePendingImage = false) {
    try { const el = $('invImg'); if (el) { el.removeAttribute('multiple'); el.value = ''; } } catch(e) {}
    if (_pendingLocalImageRefs.img1 && !preservePendingImage && !getEditingProductId() && window.qsdb && window.qsdb.clearPendingImage) {
      window.qsdb.clearPendingImage(_pendingLocalImageRefs.img1).catch(() => {});
      revokePendingImagePreview(_pendingLocalImageRefs.img1);
    }
    _pendingLocalImageRefs.img1 = null;
    const img  = $('invImgPreviewImg');
    const clr  = $('invImgClear');
    const icon = $('invImg1BtnIcon');
    if (img)  { img.src = ''; img.style.display = 'none'; }
    if (clr)  clr.style.display = 'none';
    if (icon) { icon.textContent = '＋'; icon.style.display = ''; }
  }

  function clearInvImage2(preservePendingImage = false) {
    try { const el = $('invImg2'); if (el) el.value = ''; } catch(e) {}
    if (_pendingLocalImageRefs.img2 && !preservePendingImage && !getEditingProductId() && window.qsdb && window.qsdb.clearPendingImage) {
      window.qsdb.clearPendingImage(_pendingLocalImageRefs.img2).catch(() => {});
      revokePendingImagePreview(_pendingLocalImageRefs.img2);
    }
    _pendingLocalImageRefs.img2 = null;
    const img  = $('invImgPreviewImg2');
    const clr  = $('invImgClear2');
    const icon = $('invImg2BtnIcon');
    if (img)  { img.src = ''; img.style.display = 'none'; }
    if (clr)  clr.style.display = 'none';
    if (icon) { icon.textContent = '＋'; icon.style.display = ''; }
  }

  function showImageInSlot(url, slot) {
    const isSlot1 = slot === 'img1';
    const imgId   = isSlot1 ? 'invImgPreviewImg'  : 'invImgPreviewImg2';
    const clrId   = isSlot1 ? 'invImgClear'        : 'invImgClear2';
    const iconId  = isSlot1 ? 'invImg1BtnIcon'     : 'invImg2BtnIcon';
    const img  = $(imgId);
    const clr  = $(clrId);
    const icon = $(iconId);
    if (img)  { img.src = url; img.style.display = 'block'; }
    if (clr)  clr.style.display = 'block';
    if (icon) icon.style.display = 'none';
  }

  const _uploadInProgress = { img1: false, img2: false };
  // A selected image can be durable locally even when Storage is unreachable.
  // These refs are attached to the next queued product mutation and are
  // uploaded by indexeddb_sync.js when connectivity is available.
  const _pendingLocalImageRefs = { img1: null, img2: null };
  const _pendingImagePreviewUrls = Object.create(null);
  let _addProductFormSession = 0;
  const _imageSlotGeneration = { img1: 0, img2: 0 };
  function isCurrentImageSelection(context) {
    const activeUser = user();
    return !!context && !!activeUser &&
      String(activeUser.id || '') === context.userId &&
      _addProductFormSession === context.formSession &&
      _imageSlotGeneration[context.slot] === context.selectionGeneration &&
      String(getEditingProductId() || '') === context.productId;
  }
  window.__QS_SYNCED_PRODUCT_IMAGES = function (productId, imageUrls, clearedRefs) {
    if (String(getEditingProductId() || '') !== String(productId || '')) return;
    const cleared = Array.isArray(clearedRefs) ? clearedRefs : [];
    if (_pendingLocalImageRefs.img1 && cleared.includes(_pendingLocalImageRefs.img1)) {
      _pendingLocalImageRefs.img1 = null;
      if (imageUrls && imageUrls.img1) showImageInSlot(imageUrls.img1, 'img1');
    }
    if (_pendingLocalImageRefs.img2 && cleared.includes(_pendingLocalImageRefs.img2)) {
      _pendingLocalImageRefs.img2 = null;
      if (imageUrls && imageUrls.img2) showImageInSlot(imageUrls.img2, 'img2');
    }
  };
  // A sync that finishes an older upload may only replace the exact staged
  // reference still present in local state. A newer image selection wins.
  window.__QS_REBASE_PENDING_PRODUCT_IMAGE = function (productId, clearedRefs, imageUrls) {
    const product = (state().products || []).find(row => String(row.id) === String(productId || ''));
    if (!product) return false;
    const cleared = Array.isArray(clearedRefs) ? clearedRefs : [];
    const refs = product.localImageRefs || {};
    const nextRefs = Object.assign({}, refs);
    const patch = {};
    if (refs.img1 && cleared.includes(refs.img1) && imageUrls && imageUrls.img1) {
      patch.image = imageUrls.img1;
      nextRefs.img1 = null;
    }
    if (refs.img2 && cleared.includes(refs.img2) && imageUrls && imageUrls.img2) {
      patch.image2 = imageUrls.img2;
      nextRefs.img2 = null;
    }
    if (!Object.keys(patch).length) return false;
    patch.localImageRefs = nextRefs.img1 || nextRefs.img2 ? nextRefs : null;
    return app().updateProduct(productId, patch);
  };
  function revokePendingImagePreview(ref) {
    const url = ref && _pendingImagePreviewUrls[ref];
    if (url) { try { URL.revokeObjectURL(url); } catch (_) {} delete _pendingImagePreviewUrls[ref]; }
  }
  async function resolvePendingImagePreview(ref, expectedUserId) {
    if (!ref || !window.qsdb || typeof window.qsdb.getPendingImage !== 'function') return null;
    if (_pendingImagePreviewUrls[ref]) return _pendingImagePreviewUrls[ref];
    const record = await window.qsdb.getPendingImage(ref);
    if (!record || !record.blob || !record.userId || String(record.userId) !== String(expectedUserId || '')) return null;
    const url = URL.createObjectURL(record.blob);
    _pendingImagePreviewUrls[ref] = url;
    return url;
  }
  async function restorePendingProductImagePreviews() {
    const currentUser = user();
    if (!currentUser || !window.qsdb || typeof window.qsdb.getPendingImage !== 'function') return;
    let changed = false;
    for (const product of (state().products || [])) {
      const refs = product.localImageRefs || {};
      const patch = {};
      if (refs.img1) {
        try { const url = await resolvePendingImagePreview(refs.img1, currentUser.id); if (url) patch.image = url; }
        catch (e) { errlog('Pending product image preview restore failed', e); }
      }
      if (refs.img2) {
        try { const url = await resolvePendingImagePreview(refs.img2, currentUser.id); if (url) patch.image2 = url; }
        catch (e) { errlog('Pending secondary image preview restore failed', e); }
      }
      if (Object.keys(patch).length && app().updateProduct(product.id, patch)) changed = true;
    }
    if (changed) { renderInventory(); renderProducts(); }
  }
  window.__QS_RELEASE_PENDING_IMAGE_PREVIEW = revokePendingImagePreview;

  function setSlotUploading(slot, uploading) {
    _uploadInProgress[slot] = uploading;
    const previewId = slot === 'img1' ? 'invImgPreview'  : 'invImgPreview2';
    const preview   = $(previewId);
    if (!preview) return;
    let spinner = preview.querySelector('.qs-slot-spinner');
    if (uploading) {
      if (!spinner) {
        spinner = document.createElement('div');
        spinner.className = 'qs-slot-spinner';
        spinner.style.cssText = 'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,0.45);border-radius:8px;z-index:2;';
        spinner.innerHTML = '<div style="width:22px;height:22px;border:3px solid rgba(255,255,255,0.2);border-top-color:#fff;border-radius:50%;animation:spin 0.7s linear infinite;"></div>';
        preview.style.position = 'relative';
        preview.appendChild(spinner);
      }
      preview.style.display = 'flex';
    } else {
      if (spinner) spinner.remove();
    }
  }

  function isAnyUploadInProgress() {
    return _uploadInProgress.img1 || _uploadInProgress.img2;
  }

  // Android document providers can briefly report a selected image as
  // unreadable. Retry only that specific file-read failure; never retry decode,
  // compression, IndexedDB staging, or a remote upload.
  async function readImageBlobWithRetry(file, context) {
    const delays = [250, 750];
    let lastError = null;
    for (let attempt = 0; attempt <= delays.length; attempt++) {
      if (!isCurrentImageSelection(context)) return null;
      try {
        const buffer = await new Promise((resolve, reject) => {
          try {
            const reader = new FileReader();
            reader.onerror = () => reject(reader.error || new Error('File read failed.'));
            reader.onload = () => {
              if (!(reader.result instanceof ArrayBuffer)) {
                reject(new Error('File read returned no image bytes.'));
              } else {
                resolve(reader.result);
              }
            };
            reader.readAsArrayBuffer(file);
          } catch (error) {
            reject(error);
          }
        });
        if (!isCurrentImageSelection(context)) return null;
        return new Blob([buffer], { type: file.type || 'application/octet-stream' });
      } catch (error) {
        lastError = error;
        const errorName = error && error.name ? String(error.name) : 'UnknownError';
        if (errorName !== 'NotReadableError' || attempt >= delays.length) break;
        await new Promise(resolve => setTimeout(resolve, delays[attempt]));
      }
    }
    if (!isCurrentImageSelection(context)) return null;
    const errorName = lastError && lastError.name ? String(lastError.name) : 'UnknownError';
    const readError = new Error('The selected image could not be read (QS_IMAGE_READ_' +
      errorName.replace(/[^A-Za-z0-9_-]/g, '').toUpperCase() +
      '). Please select it again.');
    readError.name = 'ImageFileReadError';
    readError.stage = 'file-read';
    readError.originalErrorName = errorName;
    throw readError;
  }

  async function uploadImageToSlot(file, slot, context) {
    const u = user();
    if (!u) { toast('Not logged in.', 'error'); return null; }
    if (!isCurrentImageSelection(context)) return null;
    if (file.size > 20 * 1024 * 1024) { toast('Image too large (max 20 MB before optimization).', 'error'); return null; }
    setSlotUploading(slot, true);
    let stagedRef = null;
    try {
      // Stabilize the picker File as an in-memory Blob before decoder fallbacks
      // or IndexedDB staging; this keeps provider read retries separate from sync.
      const imageBlob = await readImageBlobWithRetry(file, context);
      if (!imageBlob || !isCurrentImageSelection(context)) return null;
      const blob = await compressImage(imageBlob);
      if (!isCurrentImageSelection(context)) return null;
      if (!blob || !blob.size || blob.size > 5 * 1024 * 1024) {
        throw new Error('The optimized image is still too large. Choose a smaller photo and try again.');
      }
      const prefix = slot === 'img2' ? '2_' : '';
      const fileName = u.id + '/' + prefix + Date.now() + '_' + Math.random().toString(36).slice(2, 8) + '.jpg';
      if (!window.qsdb || typeof window.qsdb.putPendingImage !== 'function') {
        throw new Error('Offline image storage is unavailable on this device.');
      }
      stagedRef = 'img_' + uid() + '_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
      await window.qsdb.putPendingImage({
        id: stagedRef, userId: u.id, slot: slot, path: fileName,
        blob: blob, contentType: 'image/jpeg', createdAt: Date.now()
      });
      if (!isCurrentImageSelection(context)) {
        await window.qsdb.clearPendingImage(stagedRef).catch(() => {});
        stagedRef = null;
        return null;
      }
      const localUrl = URL.createObjectURL(blob);
      _pendingImagePreviewUrls[stagedRef] = localUrl;
      toast(navigator.onLine
        ? 'Image prepared and saved on this device. It will sync when you save the product.'
        : 'Image saved offline. It will sync when you save the product and reconnect.', 'info');
      return { url: localUrl, localImageRef: stagedRef };
    } catch (err) {
      if (stagedRef && window.qsdb && window.qsdb.clearPendingImage) {
        await window.qsdb.clearPendingImage(stagedRef).catch(() => {});
        revokePendingImagePreview(stagedRef);
      }
      if (!isCurrentImageSelection(context)) return null;
      // Keep diagnostics deliberately non-identifying: stage, error name,
      // MIME type and byte size only. Never send the filename or image contents.
      errlog('Image preparation failed', {
        stage: err && err.stage || 'decode-or-stage',
        errorName: err && err.originalErrorName || err && err.name || 'UnknownError',
        mimeType: String(file.type || 'unknown').slice(0, 80),
        sizeBytes: Number(file.size) || 0
      });
      toast('Image could not be saved: ' + (err && err.message || 'The image could not be prepared. Please choose another image and try again.'), 'error');
      return null;
    } finally {
      if (isCurrentImageSelection(context)) setSlotUploading(slot, false);
    }
  }
  function initImageUploadHandler() {
    async function handleFileForSlot(file, slot) {
      if (!file) return;
      const activeUser = user();
      if (!activeUser || !activeUser.id) { toast('Not logged in.', 'error'); return; }
      const context = {
        slot: slot, userId: String(activeUser.id),
        productId: String(getEditingProductId() || ''),
        formSession: _addProductFormSession,
        selectionGeneration: ++_imageSlotGeneration[slot]
      };
      const previousRef = _pendingLocalImageRefs[slot];
      const result = await uploadImageToSlot(file, slot, context);
      if (!result || !result.url) return;
      // A failed replacement must not erase the image already attached to an edited product.
      if (!isCurrentImageSelection(context)) {
        if (window.qsdb && window.qsdb.clearPendingImage) await window.qsdb.clearPendingImage(result.localImageRef).catch(() => {});
        revokePendingImagePreview(result.localImageRef);
        return;
      }
      if (!context.productId && previousRef && previousRef !== result.localImageRef &&
          window.qsdb && window.qsdb.clearPendingImage) {
        await window.qsdb.clearPendingImage(previousRef).catch(() => {});
        revokePendingImagePreview(previousRef);
      }
      showImageInSlot(result.url, slot);
      _pendingLocalImageRefs[slot] = result.localImageRef;
      scheduleAddProductDraftSave();
    }

    const bothBtn      = $('invPhotoBothBtn');
    const imgBothInput = $('invImgBoth');   // static multiple — safe to .click() on Android

    if (bothBtn && imgBothInput) {
      bothBtn.addEventListener('click', function () {
        imgBothInput.value = ''; // reset so re-selecting same files fires change
        imgBothInput.click();
      });
      imgBothInput.addEventListener('change', async function (e) {
        const files = Array.from(e.target.files || []);
        const tasks = [];
        if (files[0]) tasks.push(handleFileForSlot(files[0], 'img1'));
        if (files[1]) tasks.push(handleFileForSlot(files[1], 'img2'));
        await Promise.all(tasks);
        imgBothInput.value = '';
      });
    }

    const img1Btn   = $('invImg1Btn');
    const img1Input = $('invImg');          // single-slot input — no multiple
    if (img1Btn && img1Input) {
      img1Btn.addEventListener('click', function () {
        img1Input.removeAttribute('multiple');
        img1Input.value = ''; // allow selecting the same image again
        img1Input.click();
      });
      img1Input.addEventListener('change', async function (e) {
        const files = e.target.files;
        if (!files || !files.length) return;
        const tasks = [];
        if (files[0]) tasks.push(handleFileForSlot(files[0], 'img1'));
        if (files[1]) tasks.push(handleFileForSlot(files[1], 'img2'));
        await Promise.all(tasks);
        img1Input.removeAttribute('multiple');
        img1Input.value = '';
      });
    }

    const img2Btn   = $('invImg2Btn');
    const img2Input = $('invImg2');
    if (img2Btn && img2Input) {
      img2Btn.addEventListener('click', function () {
        img2Input.value = ''; // allow selecting the same image again
        img2Input.click();
      });
      img2Input.addEventListener('change', async function (e) {
        const file = e.target.files && e.target.files[0];
        await handleFileForSlot(file, 'img2');
        img2Input.value = '';
      });
    }

    const clr1 = $('invImgClear');
    if (clr1) clr1.addEventListener('click', function (e) { e.preventDefault(); clearInvImage(); scheduleAddProductDraftSave(); });
    const clr2 = $('invImgClear2');
    if (clr2) clr2.addEventListener('click', function (e) { e.preventDefault(); clearInvImage2(); scheduleAddProductDraftSave(); });

    // ── "Cost & stock" collapsible row toggle ────────────────────────────
    const moreToggle = $('invMoreDetailsToggle');
    const moreRow    = $('invMoreDetailsRow');
    if (moreToggle && moreRow) {
      moreToggle.setAttribute('aria-expanded', String(moreRow.style.display !== 'none'));
      moreToggle.addEventListener('click', function () {
        const isOpen = moreRow.style.display === 'flex';
        moreRow.style.display  = isOpen ? 'none' : 'flex';
        moreToggle.textContent = isOpen ? '▸ Cost & stock' : '▴ Cost & stock';
        moreToggle.setAttribute('aria-expanded', String(!isOpen));
      });
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // ADD / EDIT FORM
  // ══════════════════════════════════════════════════════════════════════════
  // Commit the durable action before exposing a product mutation in live state.
  // If IndexedDB rejects the queue write, the caller's product/form remains untouched.
  async function queueProductMutationBeforeApply(syncType, queuedProduct, applyMutation, expectedOwnerId) {
    if (!window.qsdb || typeof window.qsdb.addPendingChange !== 'function') {
      throw new Error('Offline sync queue is not ready.');
    }
    const ownerBeforeQueue = user();
    const ownerId = ownerBeforeQueue && ownerBeforeQueue.id ? String(ownerBeforeQueue.id) : null;
    if (!ownerId || !expectedOwnerId || ownerId !== String(expectedOwnerId)) {
      throw new Error('The signed-in account changed. Recheck the product and try saving again.');
    }
    const queuedActionId = await window.qsdb.addPendingChange({ type: syncType, item: queuedProduct });
    if (queuedActionId == null) {
      throw new Error('Product mutation was not persisted to the offline sync queue.');
    }
    const ownerAfterQueue = user();
    if (!ownerAfterQueue || String(ownerAfterQueue.id || '') !== ownerId) {
      const accountChangedError = new Error('The account changed after the product was queued. Reload QuickShop to reconcile the saved change.');
      accountChangedError.queueCommitted = true;
      throw accountChangedError;
    }
    try {
      if (typeof applyMutation === 'function') applyMutation();
    } catch (error) {
      const applyError = new Error(error && error.message
        ? error.message : 'Local product mutation failed after queue commit.');
      applyError.queueCommitted = true;
      applyError.originalError = error;
      throw applyError;
    }
    return queuedActionId;
  }

  async function queueProductBatchMutationBeforeApply(products, applyMutation, expectedOwnerId) {
    if (!Array.isArray(products) || !products.length) return [];
    const ownerBeforeQueue = user();
    const ownerId = ownerBeforeQueue && ownerBeforeQueue.id ? String(ownerBeforeQueue.id) : null;
    if (!ownerId || !expectedOwnerId || ownerId !== String(expectedOwnerId)) {
      throw new Error('The signed-in account changed. Select the CSV file again before importing.');
    }
    if (!window.qsdb || typeof window.qsdb.addPendingChanges !== 'function') {
      throw new Error('Bulk import queue is not ready.');
    }
    const actions = products.map(product => ({ type: 'addProduct', item: product }));
    const queuedActionIds = await window.qsdb.addPendingChanges(actions);
    const ownerAfterQueue = user();
    if (!ownerAfterQueue || String(ownerAfterQueue.id || '') !== ownerId) {
      const accountChangedError = new Error('The account changed after the product batch was queued. Reload QuickShop before continuing.');
      accountChangedError.queueCommitted = true;
      throw accountChangedError;
    }
    if (!Array.isArray(queuedActionIds) || queuedActionIds.length !== products.length ||
        queuedActionIds.some(id => id == null)) {
      const incompleteQueueError = new Error('The complete product batch could not be verified after the queue transaction resolved.');
      incompleteQueueError.queueCommitted = true;
      throw incompleteQueueError;
    }
    try {
      if (typeof applyMutation === 'function') applyMutation();
    } catch (error) {
      const applyError = new Error(error && error.message
        ? error.message : 'Local product batch mutation failed after queue commit.');
      applyError.queueCommitted = true;
      applyError.queuedActionIds = queuedActionIds;
      applyError.originalError = error;
      throw applyError;
    }
    return queuedActionIds;
  }

  function clearAddForm(preservePendingImages = false) {
    _addProductFormSession += 1;
    _imageSlotGeneration.img1 += 1;
    _imageSlotGeneration.img2 += 1;
    setSlotUploading('img1', false);
    setSlotUploading('img2', false);
    cancelAddProductDraftSave();
    ['invId','invName','invBarcode','invPrice','invDesc'].forEach(id => {
      const el = $(id); if (el) el.value = '';
    });

    // ── Restore last-used cost / qty so batch-adding similar products
    //    doesn't require re-typing the same values every time.
    const invCost = $('invCost');
    const invQty  = $('invQty');
    const lastCost = localStorage.getItem('qs_last_cost') || '';
    const lastQty  = localStorage.getItem('qs_last_qty')  || '';
    if (invCost) invCost.value = lastCost;
    if (invQty)  invQty.value  = lastQty;

    // Cost and stock are core inventory details; keep them visible by default.
    const moreRow    = $('invMoreDetailsRow');
    const moreToggle = $('invMoreDetailsToggle');
    if (moreRow) moreRow.style.display = 'flex';
    if (moreToggle) {
      moreToggle.textContent = '▴ Cost & stock';
      moreToggle.setAttribute('aria-expanded', 'true');
    }

    // ── Pre-select last-used category ─────────────────────────────────────
    const invCategory = $('invCategory');
    if (invCategory) {
      const lastCat = localStorage.getItem('qs_last_cat');
      invCategory.value = lastCat || state().categories[0] || 'Others';
    }

    clearInvImage(preservePendingImages);
    clearInvImage2(preservePendingImages);
    setEditingProductId(null);
    const addProductBtn    = $('addProductBtn');
    const cancelProductBtn = $('cancelProductBtn');
    if (addProductBtn)    addProductBtn.textContent           = 'Save Product';
    if (cancelProductBtn) cancelProductBtn.style.display      = 'none';
  }

  const ADD_PRODUCT_DRAFT_PREFIX = 'qs_add_product_draft_v1_';
  let _addProductDraftTimer = null;
  let _draftSavedTimer = null;

  function addProductDraftKey() {
    const u = user();
    return u && u.id ? ADD_PRODUCT_DRAFT_PREFIX + u.id : null;
  }

  function readAddProductDraft() {
    const key = addProductDraftKey();
    if (!key) return null;
    try {
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const draft = JSON.parse(raw);
      if (!draft || ![1, 2].includes(draft.version) || !draft.fields || typeof draft.fields !== 'object' || Array.isArray(draft.fields)) return null;
      // Remove phantom records created by older builds from remembered defaults alone.
      if (!hasMeaningfulAddProductDraft(draft.fields)) {
        localStorage.removeItem(key);
        return null;
      }
      return draft;
    } catch (e) { errlog('Add Product draft read failed', e); return null; }
  }

  function collectAddProductDraft() {
    const value = id => { const el = $(id); return el ? String(el.value || '').slice(0, 500) : ''; };
    const imageUrl = id => {
      const el = $(id); const src = el && el.src ? el.src : '';
      return /^https?:\/\//i.test(src) && src !== window.location.href ? src : '';
    };
    return {
      invName: value('invName'), invBarcode: value('invBarcode'),
      invPrice: value('invPrice'), invCost: value('invCost'), invQty: value('invQty'),
      invCategory: value('invCategory'), invDesc: value('invDesc'),
      image: imageUrl('invImgPreviewImg'), image2: imageUrl('invImgPreviewImg2'),
      imageRef: _pendingLocalImageRefs.img1 || null,
      image2Ref: _pendingLocalImageRefs.img2 || null
    };
  }

  function cancelAddProductDraftSave() {
    if (_addProductDraftTimer) {
      clearTimeout(_addProductDraftTimer);
      _addProductDraftTimer = null;
    }
  }

  function isAddProductWorkspaceOpen() {
    const workspace = $('addProductWorkspace');
    return !!workspace && workspace.style.display !== 'none' &&
      workspace.getAttribute('aria-hidden') !== 'true';
  }

  function hasMeaningfulAddProductDraft(fields) {
    return !!fields && !!(
      String(fields.invName || '').trim() || String(fields.invBarcode || '').trim() ||
      String(fields.invPrice || '').trim() || String(fields.invDesc || '').trim() ||
      fields.image || fields.image2 || fields.imageRef || fields.image2Ref
    );
  }

  function saveAddProductDraft() {
    _addProductDraftTimer = null;
    if (getEditingProductId() || !isAddProductWorkspaceOpen()) return false;
    const key = addProductDraftKey();
    if (!key) return false;
    const fields = collectAddProductDraft();
    // Remembered cost/quantity/category defaults are not meaningful product details.
    if (!hasMeaningfulAddProductDraft(fields)) return false;
    try {
      localStorage.setItem(key, JSON.stringify({ version: 2, savedAt: Date.now(), fields }));
      const saved = $('addProductDraftSaved');
      if (saved) {
        saved.style.display = 'block';
        if (_draftSavedTimer) clearTimeout(_draftSavedTimer);
        _draftSavedTimer = setTimeout(() => { saved.style.display = 'none'; }, 2200);
      }
      return true;
    } catch (e) {
      errlog('Add Product draft save failed', e);
      toast('Could not save this draft on your device.', 'error');
      return false;
    }
  }

  function scheduleAddProductDraftSave() {
    if (getEditingProductId() || !isAddProductWorkspaceOpen()) return;
    cancelAddProductDraftSave();
    _addProductDraftTimer = setTimeout(() => {
      _addProductDraftTimer = null;
      saveAddProductDraft();
    }, 250);
  }

  function removeAddProductDraft() {
    cancelAddProductDraftSave();
    const key = addProductDraftKey();
    if (key) { try { localStorage.removeItem(key); } catch (e) { errlog('Add Product draft remove failed', e); } }
    const prompt = $('addProductDraftPrompt');
    const saved = $('addProductDraftSaved');
    if (prompt) prompt.style.display = 'none';
    if (saved) saved.style.display = 'none';
  }

  function restoreAddProductDraft(draft) {
    if (!draft || !draft.fields || getEditingProductId() || !isAddProductWorkspaceOpen()) return false;
    cancelAddProductDraftSave();
    const fields = draft.fields;
    ['invName','invBarcode','invPrice','invCost','invQty','invCategory','invDesc'].forEach(id => {
      const el = $(id); if (el && typeof fields[id] === 'string') el.value = fields[id].slice(0, 500);
    });
    if (fields.image && /^https?:\/\//i.test(fields.image)) showImageInSlot(fields.image, 'img1');
    if (fields.image2 && /^https?:\/\//i.test(fields.image2)) showImageInSlot(fields.image2, 'img2');
    _pendingLocalImageRefs.img1 = fields.imageRef || null;
    _pendingLocalImageRefs.img2 = fields.image2Ref || null;
    if (fields.imageRef) {
      resolvePendingImagePreview(fields.imageRef, user() && user().id)
        .then(url => { if (url && _pendingLocalImageRefs.img1 === fields.imageRef) showImageInSlot(url, 'img1'); })
        .catch(e => errlog('Draft image restore failed', e));
    }
    if (fields.image2Ref) {
      resolvePendingImagePreview(fields.image2Ref, user() && user().id)
        .then(url => { if (url && _pendingLocalImageRefs.img2 === fields.image2Ref) showImageInSlot(url, 'img2'); })
        .catch(e => errlog('Draft secondary image restore failed', e));
    }
    const prompt = $('addProductDraftPrompt');
    if (prompt) prompt.style.display = 'none';
    toast('Draft restored. Continue where you left off.', 'success');
    return true;
  }

  function initAddProductDraftControls() {
    const form = $('addForm');
    if (form && !form.dataset.draftBound) {
      form.dataset.draftBound = '1';
      form.addEventListener('input', scheduleAddProductDraftSave);
      form.addEventListener('change', scheduleAddProductDraftSave);
    }
    const resume = $('resumeAddProductDraftBtn');
    const discard = $('discardAddProductDraftBtn');
    if (resume) resume.addEventListener('click', () => restoreAddProductDraft(readAddProductDraft()));
    if (discard) discard.addEventListener('click', () => {
      removeAddProductDraft();
      clearAddForm();
      toast('Draft discarded.', 'info');
    });
  }

  function showAddForm() {
    _addProductFormSession += 1;
    populateCategoryDropdown();
    const addForm = $('addForm');
    const workspace = $('addProductWorkspace');
    const content = $('addProductWorkspaceContent');
    if (!addForm || !workspace || !content) return;

    if (addWorkspaceCloseTimer) {
      clearTimeout(addWorkspaceCloseTimer);
      addWorkspaceCloseTimer = null;
    }
    lockAddWorkspaceBackgroundScroll();
    if (addForm.parentElement !== content) content.appendChild(addForm);
    addForm.style.display = 'flex';
    addForm.style.opacity = '';
    addForm.style.transform = '';
    content.scrollTop = 0;
    workspace.style.display = 'flex';
    workspace.classList.remove('closing');
    workspace.setAttribute('aria-hidden', 'false');
    const title = $('addProductWorkspaceTitle');
    if (title) title.textContent = getEditingProductId() ? 'Edit product' : 'Add product';
    const draftPrompt = $('addProductDraftPrompt');
    const draft = !getEditingProductId() ? readAddProductDraft() : null;
    if (draftPrompt) draftPrompt.style.display = draft ? 'flex' : 'none';
    const draftSaved = $('addProductDraftSaved');
    if (draftSaved) draftSaved.style.display = 'none';
    const backBtn = $('closeAddProductWorkspaceBtn');
    if (backBtn) backBtn.onclick = hideAddForm;
    document.body.classList.add('modal-open');

    // Avoid opening the Android keyboard as a side effect of presenting the form.
    const canAutoFocus = !!(window.matchMedia && window.matchMedia('(pointer: fine)').matches);
    if (canAutoFocus) {
      requestAnimationFrame(() => {
        const invName = $('invName');
        if (invName) {
          try { invName.focus({ preventScroll: true }); }
          catch (_) { invName.focus(); }
        }
      });
    }
  }

  function hideAddForm() {
    const addForm = $('addForm');
    const workspace = $('addProductWorkspace');
    const mount = $('addFormMount');
    // Panel navigation calls this shared cleanup hook even when Add Product is closed.
    // A closed workspace must never save defaults or create a phantom draft.
    if (!workspace || workspace.style.display === 'none' ||
        workspace.getAttribute('aria-hidden') === 'true') return;

    cancelAddProductDraftSave();
    const draftWasSaved = !getEditingProductId() && saveAddProductDraft();
    if (draftWasSaved) toast('Your progress has been saved on this device.', 'success');
    clearAddForm(draftWasSaved);

    workspace.classList.add('closing');
    workspace.setAttribute('aria-hidden', 'true');
    if (addWorkspaceCloseTimer) clearTimeout(addWorkspaceCloseTimer);
    addWorkspaceCloseTimer = setTimeout(() => {
      workspace.style.display = 'none';
      workspace.classList.remove('closing');
      if (addForm) {
        addForm.style.display = 'none';
        addForm.style.opacity = '';
        addForm.style.transform = '';
        if (mount && addForm.parentElement !== mount) mount.appendChild(addForm);
      }
      document.body.classList.remove('modal-open');
      unlockAddWorkspaceBackgroundScroll();
      addWorkspaceCloseTimer = null;
    }, 220);
  }

  function populateCategoryDropdown() {
    const invCategory = $('invCategory');
    if (!invCategory) return;
    invCategory.innerHTML = '';
    const cats = state().categories || [];
    cats.forEach(cat => {
      const o = document.createElement('option');
      o.value = cat; o.textContent = cat;
      invCategory.appendChild(o);
    });
    if (!cats.includes('Others')) {
      const o = document.createElement('option');
      o.value = 'Others'; o.textContent = 'Others';
      invCategory.appendChild(o);
    }
  }

  function validateProduct(name, price, cost, qty, barcode, currentId = null) {
    if (!name || !name.trim()) return { valid: false, error: 'Product name is required' };
    if (price <= 0)            return { valid: false, error: 'Price must be greater than 0' };
    if (cost  < 0)             return { valid: false, error: 'Cost cannot be negative' };
    if (qty   < 0)             return { valid: false, error: 'Stock cannot be negative' };
    if (barcode) {
      const bc = String(barcode).trim();
      const existing = state().products.find(p => p.barcode && String(p.barcode).trim() === bc && p.id !== currentId);
      if (existing) return { valid: false, error: 'Barcode already used for "' + existing.name + '".' };
    }
    return { valid: true };
  }

  function initAddProductHandler() {
    initAddProductDraftControls();
    const addProductBtn    = $('addProductBtn');
    const cancelProductBtn = $('cancelProductBtn');

    if (addProductBtn) {
      addProductBtn.addEventListener('click', async function () {
        const invName          = $('invName');
        const invBarcode       = $('invBarcode');
        const invPrice         = $('invPrice');
        const invCost          = $('invCost');
        const invQty           = $('invQty');
        const invCategory      = $('invCategory');
        const invImgPreviewImg  = $('invImgPreviewImg');
        const invImgPreviewImg2 = $('invImgPreviewImg2');

        if (isAnyUploadInProgress()) {
          toast('Please wait — image is still uploading…', 'info');
          return;
        }

        const invDesc = $('invDesc');
        const name     = ((invName     && invName.value)    || '').trim();
        const barcode  = ((invBarcode  && invBarcode.value) || '').trim();
        const price    = window.n(invPrice    && invPrice.value);
        const cost     = window.n(invCost     && invCost.value);
        const qty      = window.n(invQty      && invQty.value);
        const category = (invCategory && invCategory.value) || 'Others';
        const desc     = ((invDesc && invDesc.value) || '').trim().slice(0, 500);
        const image    = (invImgPreviewImg  && invImgPreviewImg.src  && invImgPreviewImg.src  !== window.location.href) ? invImgPreviewImg.src  : null;
        const image2   = (invImgPreviewImg2 && invImgPreviewImg2.src && invImgPreviewImg2.src !== window.location.href) ? invImgPreviewImg2.src : null;

        const editingId = getEditingProductId();
        const valid = validateProduct(name, price, cost, qty, barcode, editingId);
        if (!valid.valid) { toast(valid.error, 'error'); return; }

        const origText = addProductBtn.textContent;
        addProductBtn.disabled = true;
        addProductBtn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px"><span style="width:12px;height:12px;border:2px solid rgba(255,255,255,0.3);border-top-color:#fff;border-radius:50%;animation:spin 0.6s linear infinite;display:inline-block"></span> Saving…</span>';

        try {
          let product, syncType, expectedUpdatedAt = null, stockDelta = null, _queuedLocalImageRefs = null;
          let _supersededLocalImageRefs = null;
          let _editPatch = null;
          const canonicalId = selectedCanonicalId();

          if (editingId) {
            // Snapshot the existing product before building the queued patch.
            // The live state is not changed until IndexedDB confirms the action.
            const _existing = state().products.find(p => p.id === editingId);
            if (!_existing) {
              toast('This product is no longer available. Refresh inventory and try again.', 'warning');
              return;
            }
            _supersededLocalImageRefs = _existing && _existing.localImageRefs
              ? Object.assign({}, _existing.localImageRefs) : null;
            if (_existing && _existing.syncConflict) {
              toast('This product changed on another device. Your local changes are preserved; review the latest version before saving again.', 'warning');
              return;
            }
            expectedUpdatedAt = _existing && _existing.serverUpdatedAt != null
              ? _existing.serverUpdatedAt : null;
            stockDelta = qty - Number(_existing && _existing.qty || 0);
            _editPatch = {
              name, barcode: barcode || null, price, cost, qty, category,
              image, image2: image2 || null, description: desc || null,
              updatedAt: Date.now()
            };
            product = Object.assign({}, _existing, _editPatch);
            syncType = 'updateProduct';
            _queuedLocalImageRefs = {
              img1: _pendingLocalImageRefs.img1 || null,
              img2: _pendingLocalImageRefs.img2 || null
            };
          } else {
            product = {
              id: uid(), name, price, cost, qty: qty || 0, category,
              image, image2: image2 || null, icon: null,
              description: desc || null,
              barcode: barcode || null, createdAt: Date.now(), updatedAt: Date.now()
            };
            syncType = 'addProduct';
            // Capture durable offline-image references before queueing. The
            // Blobs remain in IndexedDB and the form pointers remain intact if
            // the queue transaction fails.
            _queuedLocalImageRefs = {
              img1: _pendingLocalImageRefs.img1 || null,
              img2: _pendingLocalImageRefs.img2 || null
            };
          }

          const queuedProduct = Object.assign({}, product);
          if (canonicalId) queuedProduct.canonicalId = canonicalId;
          if (syncType === 'updateProduct' && expectedUpdatedAt != null) {
            queuedProduct.expectedUpdatedAt = Number(expectedUpdatedAt);
            queuedProduct.stockDelta = Number(stockDelta || 0);
          }
          const _localRefsForQueue = _queuedLocalImageRefs || {
            img1: _pendingLocalImageRefs.img1 || null,
            img2: _pendingLocalImageRefs.img2 || null
          };
          const _saveOwner = user();
          const _saveOwnerId = _saveOwner && _saveOwner.id ? String(_saveOwner.id) : null;
          for (const _imageRef of [_localRefsForQueue.img1, _localRefsForQueue.img2].filter(Boolean)) {
            let _pendingImage = null;
            try {
              _pendingImage = window.qsdb && typeof window.qsdb.getPendingImage === 'function'
                ? await window.qsdb.getPendingImage(_imageRef) : null;
            } catch (_imageReadError) {
              errlog('Could not read staged product image before save', _imageReadError);
              toast('The selected image could not be checked on this device. Your form is unchanged; please try saving again.', 'error');
              return;
            }
            if (!_saveOwnerId || !_pendingImage || !_pendingImage.blob ||
                String(_pendingImage.userId || '') !== _saveOwnerId) {
              toast('This image is not available to the current account. Please select it again while signed in to this vendor account.', 'warning');
              return;
            }
          }
          if (!user() || String(user().id || '') !== _saveOwnerId) {
            toast('The signed-in account changed. Please review the product and save again.', 'warning');
            return;
          }
          queuedProduct.localImageRefs = (_localRefsForQueue.img1 || _localRefsForQueue.img2)
            ? _localRefsForQueue : null;
          const _currentRefs = [_localRefsForQueue.img1, _localRefsForQueue.img2].filter(Boolean);
          queuedProduct.supersededLocalImageRefs = _supersededLocalImageRefs
            ? Object.values(_supersededLocalImageRefs).filter(ref => ref && !_currentRefs.includes(ref))
            : [];
          // Keep the local object ready for the mutation that follows a durable
          // queue commit; this object is not in state yet.
          product.localImageRefs = queuedProduct.localImageRefs;

          try {
            await queueProductMutationBeforeApply(syncType, queuedProduct, function () {
              if (syncType === 'addProduct') {
                app().addProduct(product);
              } else {
                const updated = app().updateProduct(editingId, Object.assign({}, _editPatch, {
                  localImageRefs: queuedProduct.localImageRefs
                }));
                if (!updated) throw new Error('Product not found after queue commit.');
              }
            }, _saveOwnerId);
          } catch (queueError) {
            errlog('product mutation queue/apply failed', queueError);
            if (queueError && queueError.queueCommitted) {
              toast('Your change is safely queued, but this screen could not be updated. Refresh to reconcile it.', 'warning');
            } else {
              toast('Product was not saved because its offline sync queue could not be persisted. Please retry.', 'error');
            }
            return;
          }

          if (syncType === 'addProduct') {
            addActivityLog('Create', 'Created product: ' + name);
            toast(navigator.onLine
              ? 'Product saved on this device. Publishing after sync completes.'
              : 'Product saved on this device. It will publish when you reconnect.', 'success');
            _pendingLocalImageRefs.img1 = null;
            _pendingLocalImageRefs.img2 = null;
            removeAddProductDraft();
            // Persist last-used values so the next add starts pre-filled.
            try { localStorage.setItem('qs_last_cost', cost > 0 ? String(cost) : ''); } catch(e) {}
            try { localStorage.setItem('qs_last_qty', qty > 0 ? String(qty) : ''); } catch(e) {}
            try { localStorage.setItem('qs_last_cat', category || ''); } catch(e) {}
            clearAddForm();
            populateCategoryDropdown();
            requestAnimationFrame(() => {
              const invName = $('invName');
              if (invName) invName.focus();
            });
          } else {
            addActivityLog('Edit', 'Updated product: ' + name);
            toast(navigator.onLine
              ? 'Product updated on this device. Publishing after sync completes.'
              : 'Product updated on this device. It will publish when you reconnect.', 'success');
            hideAddForm();
          }

          renderInventory();
          renderProducts();
          renderDashboard();
          renderChips();
          saveState().catch(e => errlog('addProduct sync', e));
        } finally {
          addProductBtn.disabled     = false;
          addProductBtn.textContent  = origText;
        }
      });
    }

    if (cancelProductBtn) cancelProductBtn.addEventListener('click', hideAddForm);

    const invDescEl = $('invDesc');
    if (invDescEl) {
      let descCounter = $('invDesc-counter');
      if (!descCounter) {
        descCounter = document.createElement('div');
        descCounter.id = 'invDesc-counter';
        descCounter.style.cssText = 'font-size:11px;font-weight:600;text-align:right;' +
          'margin-top:-4px;transition:color .15s;color:var(--text-muted);';
        invDescEl.parentNode.insertBefore(descCounter, invDescEl.nextSibling);
      }

      function updateDescCounter() {
        var len = invDescEl.value.length;
        var max = 500;
        descCounter.textContent = len + ' / ' + max;
        if (len >= 480)      descCounter.style.color = 'var(--danger, #ef4444)';
        else if (len >= 430) descCounter.style.color = 'var(--accent-amber, #f59e0b)';
        else                 descCounter.style.color = 'var(--text-muted)';
      }

      invDescEl.addEventListener('input', updateDescCounter);
      updateDescCounter();
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // INVENTORY LIST
  // ══════════════════════════════════════════════════════════════════════════
  function renderInventory() {
    const inventoryListEl = $('inventoryList');
    if (!inventoryListEl) return;
    inventoryListEl.innerHTML = '';
    const headerSearch = $('headerSearchInput');
    const q = (headerSearch && headerSearch.value.trim().toLowerCase()) || '';
    const items = (state().products || []).filter(p => {
      if (!q) return true;
      return ((p.name || '').toLowerCase().includes(q)) || (String(p.barcode || '').includes(q));
    });

    if (!items.length) {
      const no = document.createElement('div');
      no.className = 'small';
      no.style.cssText = 'padding:14px;background:var(--card-glass);border-radius:var(--radius);border:1px solid var(--border-glass);text-align:center;';
      no.textContent = q ? 'No products match your search' : 'No products in inventory';
      inventoryListEl.appendChild(no);
      return;
    }

    for (const p of items) {
      const el = document.createElement('div');
      el.className = 'inventory-card';

      const top   = document.createElement('div');
      top.className = 'inventory-top';

      const thumb = document.createElement('div');
      thumb.className = 'p-thumb';
      if (p.image) {
        const img = document.createElement('img');
        img.src = p.image; img.alt = p.name || ''; img.crossOrigin = 'anonymous';
        thumb.appendChild(img);
      } else {
        thumb.textContent = p.icon || ((p.name || '').split(' ').map(x => x[0]).slice(0, 2).join('').toUpperCase());
      }

      const info = document.createElement('div');
      info.className = 'inventory-info';

      const nme = document.createElement('div');
      nme.className = 'inventory-name'; nme.textContent = p.name || 'Unnamed';

      const meta = document.createElement('div');
      meta.className = 'inventory-meta';
      meta.textContent = (p.qty || 0) + ' in stock · ' + window.fmt(p.price);

      info.appendChild(nme);
      info.appendChild(meta);

      if (p.barcode) {
        const bc = document.createElement('div');
        bc.className = 'small'; bc.style.marginTop = '4px';
        bc.textContent = 'Barcode: ' + p.barcode;
        info.appendChild(bc);
      }
      top.appendChild(thumb);
      top.appendChild(info);

      const actions = document.createElement('div');
      actions.className = 'inventory-actions';

      const restock = document.createElement('button');
      restock.className = 'btn-restock'; restock.type = 'button';
      restock.textContent = 'Restock'; restock.dataset.restock = p.id;

      const edit = document.createElement('button');
      edit.className = 'btn-edit'; edit.type = 'button';
      edit.textContent = 'Edit'; edit.dataset.edit = p.id;

      const del = document.createElement('button');
      del.className = 'btn-delete'; del.type = 'button';
      del.textContent = 'Delete'; del.dataset.delete = p.id;

      actions.appendChild(restock);
      actions.appendChild(edit);
      actions.appendChild(del);
      el.appendChild(top);
      el.appendChild(actions);
      inventoryListEl.appendChild(el);
    }
  }

  function initInventoryListHandlers() {
    const inventoryListEl = $('inventoryList');
    if (!inventoryListEl) return;
    inventoryListEl.addEventListener('click', function (ev) {
      const restock = ev.target.closest('[data-restock]');
      if (restock) { openModalFor('add', restock.dataset.restock); return; }
      const edit = ev.target.closest('[data-edit]');
      if (edit) { openEditProduct(edit.dataset.edit); return; }
      const del = ev.target.closest('[data-delete]');
      if (del) { removeProduct(del.dataset.delete); }
    });
  }

  function openEditProduct(id) {
    const p = state().products.find(x => x.id === id);
    if (!p) { toast('Product not found', 'error'); return; }
    setEditingProductId(p.id);
    populateCategoryDropdown();

    const fields = { invId: p.id, invName: p.name || '', invBarcode: p.barcode || '',
      invPrice: p.price || '', invCost: p.cost || '', invQty: p.qty || 0,
      invDesc: p.description || '' };
    Object.entries(fields).forEach(([id, val]) => { const el = $(id); if (el) el.value = val; });

    _pendingLocalImageRefs.img1 = p.localImageRefs && p.localImageRefs.img1 || null;
    _pendingLocalImageRefs.img2 = p.localImageRefs && p.localImageRefs.img2 || null;
    if (p.image) { showImageInSlot(p.image, 'img1'); }
    else if (!_pendingLocalImageRefs.img1) { clearInvImage(); }
    if (p.image2) { showImageInSlot(p.image2, 'img2'); }
    else if (!_pendingLocalImageRefs.img2) { clearInvImage2(); }
    if (_pendingLocalImageRefs.img1) {
      const ref = _pendingLocalImageRefs.img1;
      resolvePendingImagePreview(ref, user() && user().id)
        .then(url => { if (url && _pendingLocalImageRefs.img1 === ref) showImageInSlot(url, 'img1'); })
        .catch(e => errlog('Edit image restore failed', e));
    }
    if (_pendingLocalImageRefs.img2) {
      const ref = _pendingLocalImageRefs.img2;
      resolvePendingImagePreview(ref, user() && user().id)
        .then(url => { if (url && _pendingLocalImageRefs.img2 === ref) showImageInSlot(url, 'img2'); })
        .catch(e => errlog('Edit secondary image restore failed', e));
    }

    // Keep core inventory fields visible while editing as well as adding.
    const moreRow    = $('invMoreDetailsRow');
    const moreToggle = $('invMoreDetailsToggle');
    if (moreRow && moreToggle) {
      moreRow.style.display = 'flex';
      moreToggle.textContent = '▴ Cost & stock';
      moreToggle.setAttribute('aria-expanded', 'true');
    }

    const addProductBtn    = $('addProductBtn');
    const cancelProductBtn = $('cancelProductBtn');
    if (addProductBtn)    addProductBtn.textContent        = 'Update Product';
    if (cancelProductBtn) cancelProductBtn.style.display   = 'block';

    showAddForm();

    const invCategory = $('invCategory');
    if (invCategory) invCategory.value = p.category || 'Others';
    if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
      requestAnimationFrame(() => {
        try {
          const invName = $('invName');
          if (invName) invName.focus({ preventScroll: true });
        } catch (e) {}
      });
    }
  }

  async function removeProduct(id) {
    const preDelete = state().products.find(x => x.id === id);
    if (!preDelete) return;
    const snapshot = Object.assign({}, preDelete);
    const confirmed = await showConfirm({
      title: 'Delete ' + snapshot.name + '?',
      message: 'This will permanently remove the product and all its sales history.',
      okText: 'Delete Product', okDanger: true
    });
    if (!confirmed) return;
    const owner = user();
    const ownerId = owner && owner.id ? String(owner.id) : null;
    if (!ownerId) { toast('Your session changed. Sign in again before deleting this product.', 'error'); return; }
    const deleteExpectedUpdatedAt = snapshot.serverUpdatedAt != null ? Number(snapshot.serverUpdatedAt) : null;
    const deleteItem = Object.assign({}, snapshot, {
      expectedUpdatedAt: deleteExpectedUpdatedAt,
      requestId: app().newRequestId()
    });
    let deleted = null;
    try {
      await queueProductMutationBeforeApply('removeProduct', deleteItem, function () {
        deleted = app().deleteProduct(id);
      }, ownerId);
    } catch (e) {
      errlog('delete queue/apply failed', e);
      toast(e && e.queueCommitted
        ? 'The deletion is safely queued. Refresh QuickShop to reconcile this product.'
        : 'The product was not deleted because its removal could not be saved to the offline queue.', 'error');
      return;
    }
    const productToRemove = deleted ? deleted.productCopy : snapshot;
    renderInventory(); renderProducts(); renderDashboard(); renderChips();
    toast(navigator.onLine
      ? 'Product deleted on this device. Removal is queued for sync.'
      : 'Product deleted on this device. Removal will sync when you reconnect.', 'success');
    addActivityLog('Delete', 'Deleted product: ' + productToRemove.name);
    saveState().catch(e => errlog('delete sync', e));
  }
  function initToggleAddFormHandler() {
    const toggleAddFormBtn = $('toggleAddFormBtn');
    if (!toggleAddFormBtn) return;
    toggleAddFormBtn.addEventListener('click', function (e) {
      e.preventDefault();
      setEditingProductId(null);
      clearAddForm();
      showAddForm();
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // CSV BULK IMPORT
  // ══════════════════════════════════════════════════════════════════════════
  function parseCsvRow(row) {
    const result = []; let cur = ''; let inQ = false;
    for (let i = 0; i < row.length; i++) {
      const ch = row[i];
      if (ch === '"') {
        if (inQ && row[i + 1] === '"') { cur += '"'; i++; }
        else { inQ = !inQ; }
      }
      else if (ch === ',' && !inQ) { result.push(cur.trim()); cur = ''; }
      else { cur += ch; }
    }
    result.push(cur.trim());
    return result;
  }

  function validateCsvImportRows(rows, existingProducts) {
    const seenBarcodes = new Set((existingProducts || [])
      .filter(product => product && product.barcode)
      .map(product => String(product.barcode).trim()));
    const validRows = [];
    const previewRows = [];

    (rows || []).forEach(row => {
      const name = (row.name || row.productname || '').trim();
      const price = Number(row.price || 0);
      const cost = Number(row.cost || 0);
      const stock = Number(row.stock || row.qty || row.quantity || 0);
      const category = (row.category || 'Others').trim() || 'Others';
      const barcode = (row.barcode || '').trim();
      let status = '✓ Ready';
      let statusColor = '#10b981';
      let valid = true;

      if (!name) { status = '✗ Name missing'; statusColor = '#ef4444'; valid = false; }
      else if (!Number.isFinite(price) || price <= 0) { status = '✗ Price invalid'; statusColor = '#ef4444'; valid = false; }
      else if (!Number.isFinite(cost) || cost < 0) { status = '✗ Cost invalid'; statusColor = '#ef4444'; valid = false; }
      else if (!Number.isFinite(stock) || !Number.isInteger(stock) || stock < 0) { status = '✗ Stock invalid'; statusColor = '#ef4444'; valid = false; }
      else if (barcode && seenBarcodes.has(barcode)) { status = '⚠ Barcode exists'; statusColor = '#f59e0b'; valid = false; }

      if (valid) {
        if (barcode) seenBarcodes.add(barcode);
        validRows.push({ name, price, cost, qty: stock, category, barcode });
      }
      previewRows.push({ name, price, cost, stock, category, barcode, status, statusColor, valid });
    });

    return { validRows, previewRows };
  }

  const CSV_ROW_LIMIT = 500;

  function parseCsv(text) {
    const lines = text.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return [];
    const headers = parseCsvRow(lines[0]).map(h => h.toLowerCase().replace(/[^a-z0-9]/g, ''));
    const rows = [];
    const limit = Math.min(lines.length, CSV_ROW_LIMIT + 1); 
    if (lines.length > CSV_ROW_LIMIT + 1) {
      toast('CSV has more than ' + CSV_ROW_LIMIT + ' rows — only the first ' + CSV_ROW_LIMIT + ' will be imported.', 'info');
    }
    for (let i = 1; i < limit; i++) {
      const vals = parseCsvRow(lines[i]);
      const row = {};
      headers.forEach((h, idx) => { row[h] = (vals[idx] || '').trim(); });
      rows.push(row);
    }
    return rows;
  }

  function downloadCsvTemplate() {
    const csv = 'Name,Price,Cost,Stock,Category,Barcode\nExample Product,1500,900,20,Drinks,\n';
    const blob = new Blob([csv], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'quickshop_import_template.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
  }

  function showCsvImportModal() {
    const existing = $('csvImportModal');
    if (existing) existing.remove();

    const backdrop = document.createElement('div');
    backdrop.id = 'csvImportModal';
    backdrop.style.cssText = 'position:fixed;inset:0;background:rgba(0,0,0,0.8);backdrop-filter:blur(8px);z-index:999999;display:flex;align-items:flex-end;justify-content:center;animation:fadeIn 0.2s ease;';

    const panel = document.createElement('div');
    panel.style.cssText = 'background:var(--bg-glass,#13132a);border:1px solid var(--border-glass,rgba(255,255,255,0.1));border-radius:20px 20px 0 0;padding:24px 20px 40px;width:100%;max-width:600px;max-height:90vh;overflow-y:auto;';

    const hdr = document.createElement('div');
    hdr.style.cssText = 'display:flex;align-items:center;justify-content:space-between;margin-bottom:16px;';
    const title = document.createElement('div');
    title.style.cssText = 'font-size:18px;font-weight:700;color:var(--text-primary,#f0f0f6);';
    title.textContent = 'Bulk Import Products';
    const closeX = document.createElement('button');
    closeX.innerHTML = '&times;';
    closeX.style.cssText = 'background:none;border:0;font-size:28px;color:var(--text-muted);cursor:pointer;padding:0 4px;line-height:1;';
    closeX.onclick = () => backdrop.remove();
    hdr.appendChild(title);
    hdr.appendChild(closeX);
    panel.appendChild(hdr);

    const tplRow = document.createElement('div');
    tplRow.style.cssText = 'margin-bottom:14px;';
    const tplBtn = document.createElement('button');
    tplBtn.textContent = '⬇ Download Template CSV';
    tplBtn.style.cssText = 'background:none;border:1px solid var(--border-glass,rgba(255,255,255,0.15));color:var(--text-secondary,rgba(240,240,246,0.7));padding:8px 14px;border-radius:8px;cursor:pointer;font-size:13px;';
    tplBtn.onclick = downloadCsvTemplate;
    const tplHint = document.createElement('div');
    tplHint.style.cssText = 'font-size:12px;color:var(--text-muted,rgba(240,240,246,0.45));margin-top:6px;';
    tplHint.textContent = 'Columns: Name, Price, Cost, Stock, Category, Barcode';
    tplRow.appendChild(tplBtn);
    tplRow.appendChild(tplHint);
    panel.appendChild(tplRow);

    const dropZone = document.createElement('div');
    dropZone.style.cssText = 'border:2px dashed var(--border-glass,rgba(255,255,255,0.15));border-radius:12px;padding:28px 20px;text-align:center;cursor:pointer;transition:border-color 0.2s;margin-bottom:12px;';
    const dropLabel = document.createElement('div');
    dropLabel.style.cssText = 'font-size:14px;color:var(--text-secondary);';
    dropLabel.innerHTML = '📂 Tap to choose CSV or drag &amp; drop here';
    const fileInput = document.createElement('input');
    fileInput.type = 'file'; fileInput.accept = '.csv,text/csv';
    fileInput.style.display = 'none';
    dropZone.appendChild(dropLabel);
    dropZone.appendChild(fileInput);
    dropZone.onclick = () => fileInput.click();
    dropZone.ondragover = (e) => { e.preventDefault(); dropZone.style.borderColor = 'var(--accent,#7c3aed)'; };
    dropZone.ondragleave = () => { dropZone.style.borderColor = ''; };
    dropZone.ondrop = (e) => { e.preventDefault(); dropZone.style.borderColor = ''; handleFile(e.dataTransfer.files[0]); };
    panel.appendChild(dropZone);

    const previewWrap = document.createElement('div');
    previewWrap.style.cssText = 'display:none;margin-bottom:14px;overflow-x:auto;';
    panel.appendChild(previewWrap);

    const importBtn = document.createElement('button');
    importBtn.style.cssText = 'display:none;width:100%;padding:14px;background:var(--accent,#7c3aed);color:#fff;border:0;border-radius:12px;font-size:15px;font-weight:700;cursor:pointer;';
    importBtn.textContent = 'Import Products';
    panel.appendChild(importBtn);

    let parsedRows = [];
    let preparedProducts = [];
    let preparedProductsOwnerId = null;

    function handleFile(file) {
      if (!file) return;
      const fileOwner = user();
      const fileOwnerId = fileOwner && fileOwner.id ? String(fileOwner.id) : null;
      fileInput.value = ''; // allow the same CSV to be selected again after a safe pre-queue failure
      const validMime = ['text/csv', 'text/plain', 'application/csv', 'application/vnd.ms-excel'];
      if (!validMime.includes(file.type) && !file.name.toLowerCase().endsWith('.csv')) {
        toast('Please choose a CSV file.', 'error'); return;
      }
      const reader = new FileReader();
      reader.onload = (e) => {
        parsedRows = [];
        preparedProducts = [];
        preparedProductsOwnerId = fileOwnerId;
        previewWrap.innerHTML = '';
        previewWrap.style.display = 'none';
        importBtn.style.display = 'none';

        const rows = parseCsv(e.target.result);
        if (!rows.length) { toast('CSV appears empty or unreadable', 'error'); return; }

        const validation = validateCsvImportRows(rows, state().products);
        parsedRows = validation.validRows;
        const previewRows = validation.previewRows;
        const preparedAt = Date.now();
        preparedProducts = parsedRows.map(row => ({
          id: uid(), name: row.name, price: row.price, cost: row.cost,
          qty: row.qty, category: row.category, barcode: row.barcode,
          image: null, image2: null, icon: null, createdAt: preparedAt, updatedAt: preparedAt
        }));

        const table = document.createElement('table');
        table.style.cssText = 'width:100%;border-collapse:collapse;font-size:12px;';
        const thead = document.createElement('thead');
        thead.innerHTML = '<tr style="border-bottom:1px solid rgba(255,255,255,0.1);">' +
          ['Name','Price','Cost','Stock','Category','Status'].map(h =>
            `<th style="padding:6px 8px;text-align:left;color:var(--text-muted);font-weight:600;">${h}</th>`
          ).join('') + '</tr>';
        table.appendChild(thead);
        const tbody = document.createElement('tbody');

        previewRows.forEach(row => {
          const tr = document.createElement('tr');
          tr.style.cssText = `border-bottom:1px solid rgba(255,255,255,0.05);background:${!row.valid ? 'rgba(239,68,68,0.06)' : ''};`;
          [row.name || '—', Number.isFinite(row.price) ? row.price : '—', Number.isFinite(row.cost) ? row.cost : '—',
            Number.isFinite(row.stock) ? row.stock : '—', row.category, row.status].forEach((val, i) => {
            const td = document.createElement('td');
            td.style.cssText = `padding:6px 8px;${i === 5 ? 'color:' + row.statusColor + ';font-weight:600;' : 'color:var(--text-secondary);'}`;
            td.textContent = val;
            tr.appendChild(td);
          });
          tbody.appendChild(tr);
        });

        table.appendChild(tbody);

        const summary = document.createElement('div');
        summary.style.cssText = 'font-size:13px;color:var(--text-secondary);margin-bottom:10px;';
        summary.textContent = parsedRows.length + ' of ' + rows.length + ' rows ready to import';
        previewWrap.appendChild(summary);
        previewWrap.appendChild(table);
        previewWrap.style.display = 'block';

        if (preparedProducts.length > 0) {
          importBtn.textContent   = 'Import ' + preparedProducts.length + ' Products';
          importBtn.style.display = 'block';
        }
      };
      reader.readAsText(file);
    }

    fileInput.addEventListener('change', (e) => handleFile(e.target.files[0]));

    importBtn.addEventListener('click', async function () {
      if (!preparedProducts.length || importBtn.disabled) return;
      const activeUser = user();
      const activeOwnerId = activeUser && activeUser.id ? String(activeUser.id) : null;
      if (!preparedProductsOwnerId || activeOwnerId !== preparedProductsOwnerId) {
        toast('Your signed-in account changed after this CSV was selected. Select the file again before importing.', 'error');
        return;
      }
      const batchProducts = preparedProducts.slice();
      importBtn.disabled = true;
      importBtn.textContent = '⏳ Importing…';
      let queueCommitted = false;
      try {
        await queueProductBatchMutationBeforeApply(batchProducts, function () {
          batchProducts.forEach(product => app().importProduct(product, product.category));
        }, preparedProductsOwnerId);
        queueCommitted = true;
        addActivityLog('Import', 'CSV bulk imported ' + batchProducts.length + ' products');
        await saveState();
        renderInventory(); renderProducts(); renderDashboard(); renderChips();
        toast(batchProducts.length + ' products imported ✓', 'success');
        backdrop.remove();
        if (window.qsdb && window.qsdb.syncPendingToSupabase) {
          window.qsdb.syncPendingToSupabase().catch(() => {});
        }
      } catch (e) {
        errlog('CSV import failed', e);
        if (queueCommitted || (e && e.queueCommitted)) {
          importBtn.disabled = true;
          fileInput.disabled = true;
          dropZone.style.pointerEvents = 'none';
          importBtn.textContent = 'Import queued — reload';
          toast('The products are already in the offline sync queue. Do not retry this file; reload QuickShop to refresh inventory.', 'warning');
          return;
        }
        toast('Import failed: ' + (e.message || 'unknown') + '. No products were added; you can safely retry.', 'error');
        importBtn.disabled = false;
        importBtn.textContent = 'Retry Import';
      }
    });

    backdrop.onclick = (e) => { if (e.target === backdrop) backdrop.remove(); };
    backdrop.appendChild(panel);
    document.body.appendChild(backdrop);
  }

  function initCsvImportHandler() {
    const csvImportBtn = $('csvImportBtn2') || $('csvImportBtn');
    if (csvImportBtn) csvImportBtn.addEventListener('click', showCsvImportModal);
  }

  // ══════════════════════════════════════════════════════════════════════════
  // PUBLIC API — called by appss.js
  // ══════════════════════════════════════════════════════════════════════════
  function initAll() {
    restorePendingProductImagePreviews().catch(e => errlog('Pending image recovery failed', e));
    initBarcodeScannerHandlers();
    initSmartScannerHandlers();
    initImageUploadHandler();
    initAddProductHandler();
    initInventoryListHandlers();
    initToggleAddFormHandler();
    initCsvImportHandler();
  }

  window.__QS_INVENTORY = Object.freeze({
    initAll,
    renderInventory,
    restorePendingProductImagePreviews,
    showAddForm,
    hideAddForm,
    clearAddForm,
    openEditProduct,
    populateCategoryDropdown,
    stopScanner,
    startScanner,
    showCsvImportModal,
  });

  document.dispatchEvent(new Event('qs:inventory:ready'));

})();
