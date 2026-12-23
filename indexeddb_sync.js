/* indexeddb_sync.js — Offline-first queueing and sync logic for Supabase
 *
 * SECURITY HARDENING
 * ─────────────────────────────────────────────────────────────────────────
 *  · VALID_ACTION_TYPES allowlist: unknown operations rejected before storage
 *  · validateAction(): structural check on every pending change before queuing
 *  · sanitiseProduct() / sanitiseSale(): numeric fields clamped, strings
 *    length-limited before reaching Supabase — prevents NaN, Infinity,
 *    negative prices, oversized payloads
 *  · window.qsdb frozen after assembly: external scripts cannot replace fns
 *  · Production log calls suppressed via IS_PROD flag
 *
 * BATCHING (avoids per-item HTTP round trips on reconnect)
 * ─────────────────────────────────────────────────────────────────────────
 *  · addProduct + updateProduct  → single upsert array   (1 HTTP call)
 *  · removeProduct               → single .in() delete   (1 HTTP call)
 *  · addSale                     → single upsert array   (1 HTTP call)
 *  · removeSale                  → single .in() delete   (1 HTTP call)
 *  · addStock                    → individual (read-modify-write, must stay serial)
 *  If a batch fails the entire group stays in queue for retry on next sync.
 *  Partial success within a batch is impossible — all-or-nothing per group.
 *
 * isSyncing GUARD
 * ─────────────────────────────────────────────────────────────────────────
 *  · Module-level flag prevents concurrent sync runs.
 *  · Multiple triggers (online event, auth event, manual Sync Now, page load)
 *    will coalesce: the second call returns immediately, queues no work.
 */

(function () {
  'use strict';

  var DB_NAME    = 'quickshop_db';
  var DB_VERSION = 2;
  var STORE_NAME = 'pending_sync';
  var IMAGE_STORE_NAME = 'pending_images';

  var VALID_ACTION_TYPES = Object.freeze([
    'addProduct', 'updateProduct', 'removeProduct',
    'addSale', 'removeSale', 'addStock', 'adjustStock',
    'addNote', 'updateNote', 'removeNote'
  ]);

  var IS_PROD = (
    window.location.hostname !== 'localhost' &&
    !window.location.hostname.startsWith('127.') &&
    !window.location.hostname.startsWith('192.168.')
  );
  var log  = IS_PROD ? function () {} : function () {
    var args = Array.prototype.slice.call(arguments);
    console.log.apply(console, ['[qsdb]'].concat(args));
  };
  var warn = function () {
    var args = Array.prototype.slice.call(arguments);
    console.warn.apply(console, ['[qsdb]'].concat(args));
  };

  // ── Concurrency guard ────────────────────────────────────────────────
  var isSyncing = false;
  // Coalesce lifecycle/queue sync triggers that arrive within the same
  // short window. The existing isSyncing guard only prevents overlap; it
  // does not prevent a second trigger from starting immediately after the
  // first run completes.
  var syncScheduleTimer = null;
  var SYNC_SCHEDULE_DELAY_MS = 750;
  var syncRetryTimer = null;
  var syncRetryAttempt = 0;
  var MAX_SYNC_RETRY_ATTEMPTS = 5;
  var pendingQueueWriteCount = 0;
  var pendingQueueWriteWaiters = [];

  function finishPendingQueueWrite() {
    pendingQueueWriteCount = Math.max(0, pendingQueueWriteCount - 1);
    if (pendingQueueWriteCount === 0) {
      var waiters = pendingQueueWriteWaiters.splice(0);
      waiters.forEach(function (resolve) { resolve(); });
    }
  }

  function waitForPendingQueueWrites() {
    if (pendingQueueWriteCount === 0) return Promise.resolve();
    return new Promise(function (resolve) {
      pendingQueueWriteWaiters.push(resolve);
    });
  }

  async function getStablePendingActions(userId) {
    var rows;
    do {
      await waitForPendingQueueWrites();
      rows = await window.qsdb.getAllPending(userId);
    } while (pendingQueueWriteCount > 0);
    return rows || [];
  }

  function schedulePendingSync() {
    if (!navigator.onLine) return;
    if (syncScheduleTimer) clearTimeout(syncScheduleTimer);
    syncScheduleTimer = setTimeout(function () {
      syncScheduleTimer = null;
      syncPendingToSupabase();
    }, SYNC_SCHEDULE_DELAY_MS);
  }
  function schedulePendingRetry() {
    if (!navigator.onLine || syncRetryTimer || syncRetryAttempt >= MAX_SYNC_RETRY_ATTEMPTS) return;
    var delay = Math.min(30000, 1000 * Math.pow(2, syncRetryAttempt++));
    syncRetryTimer = setTimeout(function () { syncRetryTimer = null; syncPendingToSupabase(); }, delay);
  }

  // ── IndexedDB ────────────────────────────────────────────────────────
  var dbPromise = null;

  function getDb() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!('indexedDB' in window)) {
        dbPromise = null; // allow retry if environment gains IndexedDB support
        return reject(new Error('IndexedDB not supported'));
      }
      var request = indexedDB.open(DB_NAME, DB_VERSION);
      request.onerror = function (ev) {
        console.error('[qsdb] IndexedDB open error:', ev.target.error);
        dbPromise = null; // FIXED: clear cached rejected promise so next call retries
        reject(ev.target.error);
      };
      request.onsuccess = function (ev) {
        var db = ev.target.result;
        db.onversionchange = function () {
          try { db.close(); } catch (_) {}
          dbPromise = null;
        };
        resolve(db);
      };
      request.onupgradeneeded = function (ev) {
        var db = ev.target.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME, { keyPath: 'id', autoIncrement: true });
        }
        if (!db.objectStoreNames.contains(IMAGE_STORE_NAME)) {
          db.createObjectStore(IMAGE_STORE_NAME, { keyPath: 'id' });
        }
      };
    });
    return dbPromise;
  }

  // ── Supabase readiness ───────────────────────────────────────────────
  function waitForSupabaseReady(timeoutMs) {
    return new Promise(function (resolve) {
      if (window.__QS_SUPABASE && window.__QS_SUPABASE.client)
        return resolve(window.__QS_SUPABASE);
      var waited = 0;
      var iv = setInterval(function () {
        if (window.__QS_SUPABASE && window.__QS_SUPABASE.client) {
          clearInterval(iv); return resolve(window.__QS_SUPABASE);
        }
        waited += 100;
        if (waited >= (timeoutMs || 3000)) {
          clearInterval(iv);
          warn('Supabase did not initialise within timeout.');
          return resolve(window.__QS_SUPABASE || null);
        }
      }, 100);
    });
  }

  // ── Validation ───────────────────────────────────────────────────────
  function validateAction(action) {
    if (!action || typeof action !== 'object') return 'Action must be an object';
    if (!VALID_ACTION_TYPES.includes(action.type))
      return 'Unknown action type: ' + String(action.type).slice(0, 50);
    if (!action.item || typeof action.item !== 'object')
      return 'Action must have an item object';
    var item = action.item;
    if (['addProduct','updateProduct','removeProduct','addStock','adjustStock'].includes(action.type)) {
      var id = item.id || item.productId;
      if (typeof id !== 'string' || !/^[a-zA-Z0-9_\-]{1,64}$/.test(id))
        return 'Item has invalid or missing id';
    }
    if (['addSale','removeSale'].includes(action.type)) {
      if (typeof item.id !== 'string' || !/^[a-zA-Z0-9_\-]{1,64}$/.test(item.id))
        return 'Sale item has invalid or missing id';
    }
    if (['addNote','updateNote','removeNote'].includes(action.type)) {
      if (typeof item.id !== 'string' || item.id.length < 1 || item.id.length > 64)
        return 'Note item has invalid or missing id';
    }
    return null;
  }

  // ── Sanitisers ───────────────────────────────────────────────────────
  function sanitiseProduct(p) {
    function safeNum(v)      { var n = Number(v); return (isFinite(n) && n >= 0) ? n : 0; }
    function safeStr(v, max) { return (typeof v === 'string' ? v : String(v || '')).slice(0, max); }
    return {
      id:          safeStr(p.id, 64),
      name:        safeStr((p.name || '').trim() || 'Unnamed', 200),
      description: p.description != null ? safeStr(p.description, 500) : null,
      barcode:     p.barcode  != null ? safeStr(p.barcode,  64)   : null,
      price:     safeNum(p.price),
      cost:      safeNum(p.cost),
      qty:       Math.max(0, Math.floor(safeNum(p.qty))),
      category:  safeStr(p.category || 'Others', 50),
      image:     p.image    != null ? safeStr(p.image,  4096)   : null,
      image2:    p.image2   != null ? safeStr(p.image2, 4096)   : null,
      localImageRefs: p.localImageRefs && typeof p.localImageRefs === 'object'
        ? {
            img1: safeStr(p.localImageRefs.img1 || '', 128) || null,
            img2: safeStr(p.localImageRefs.img2 || '', 128) || null
          }
        : null,
      expectedUpdatedAt: typeof p.expectedUpdatedAt === 'number' && isFinite(p.expectedUpdatedAt)
        ? p.expectedUpdatedAt : null,
      stockDelta: typeof p.stockDelta === 'number' && isFinite(p.stockDelta)
        ? Math.trunc(p.stockDelta) : null,
      icon:      p.icon     != null ? safeStr(p.icon,   10)     : null,
      canonicalId: (typeof p.canonicalId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(p.canonicalId)) ? p.canonicalId : null,
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
      updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now()
    };
  }

  function sanitiseSale(s) {
    function safeNum(v)      { var n = Number(v); return (isFinite(n) && n >= 0) ? n : 0; }
    function safeStr(v, max) { return (typeof v === 'string' ? v : String(v || '')).slice(0, max); }
    return {
      id:        safeStr(s.id, 64),
      productId: safeStr(s.productId || '', 64),
      qty:       Math.max(1, Math.floor(safeNum(s.qty))),
      price:     safeNum(s.price),
      cost:      safeNum(s.cost),
      ts:        typeof s.ts === 'number' ? s.ts : Date.now(),
      requestId: safeStr(s.requestId || s.id || '', 64),
      productName: safeStr(s.productName || '', 200) || null,
      barcode: safeStr(s.barcode || '', 100) || null,
      category: safeStr(s.category || '', 50) || null,
      paymentMethod: safeStr(s.paymentMethod || '', 50) || null
    };
  }

  function createDurableRequestId() {
    try {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    } catch (_) {}
    var bytes = new Uint8Array(16);
    try { window.crypto.getRandomValues(bytes); }
    catch (_) { for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256); }
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    var hex = Array.from(bytes, function (b) { return b.toString(16).padStart(2, '0'); }).join('');
    return hex.slice(0,8)+'-'+hex.slice(8,12)+'-'+hex.slice(12,16)+'-'+hex.slice(16,20)+'-'+hex.slice(20);
  }

  function isUuid(value) {
    return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
  }

  async function ensureActionRequestId(action) {
    var requestId = action && action.item && action.item.requestId;
    if (!isUuid(requestId)) {
      requestId = createDurableRequestId();
      action.item = Object.assign({}, action.item, { requestId: requestId });
      await window.qsdb.setPendingRequestId(action.id, requestId);
    }
    return requestId;
  }

  function getQueueOwnerId() {
    // Queue ownership must come only from the authenticated app identity.
    // Cached last-user hints are display/bootstrap aids, not authorization
    // context: after an account switch they can attribute a new offline write
    // to the previous vendor. If auth is not ready, leave the row unassigned;
    // the guarded legacy-claim path can adopt it only after local-state checks.
    try {
      var app = window.__QS_APP;
      var user = app && typeof app.getUser === 'function' ? app.getUser() : null;
      return user && user.id ? String(user.id) : null;
    } catch (_) {
      return null;
    }
  }

  // Old queue rows have no owner. Claim non-destructive actions only when their
  // entity is present in this account's local snapshot. Delete actions use a
  // separate user-scoped RLS ownership query before they may be claimed.
  function legacyActionMatchesCurrentState(action, localState) {
    if (!action || !action.item || !localState) return false;
    var item = action.item;
    function contains(rows, id) {
      return Array.isArray(rows) && id != null &&
        rows.some(function (row) { return row && String(row.id) === String(id); });
    }
    switch (action.type) {
      case 'addProduct':
      case 'updateProduct':
        return contains(localState.products, item.id);
      case 'addStock':
      case 'adjustStock':
        return contains(localState.products, item.productId);
      case 'addSale':
        return contains(localState.sales, item.id);
      case 'addNote':
      case 'updateNote':
        return contains(localState.notes, item.id);
      default:
        return false;
    }
  }

  async function claimLegacyDeleteActions(legacyActions, supabase, userId) {
    var groups = [
      { type: 'removeProduct', table: 'products' },
      { type: 'removeSale', table: 'sales' },
      { type: 'removeNote', table: 'notes' }
    ];
    var claimed = [];
    for (var gi = 0; gi < groups.length; gi++) {
      var group = groups[gi];
      var candidates = legacyActions.filter(function (action) {
        return action && !action.userId && action.type === group.type &&
          action.item && action.item.id != null;
      });
      if (!candidates.length) continue;
      var ids = Array.from(new Set(candidates.map(function (action) {
        return String(action.item.id);
      })));
      try {
        // RLS + explicit user_id filter prove ownership without exposing another
        // vendor's row. Only existing rows owned by this user may be claimed.
        var ownedResult = await supabase.from(group.table).select('id')
          .eq('user_id', userId).in('id', ids);
        if (ownedResult.error) {
          warn('Legacy ' + group.type + ' ownership check failed:', ownedResult.error);
          continue;
        }
        var ownedIds = new Set((ownedResult.data || []).map(function (row) {
          return String(row.id);
        }));
        for (var ci = 0; ci < candidates.length; ci++) {
          var candidate = candidates[ci];
          if (!ownedIds.has(String(candidate.item.id))) continue;
          try {
            if (await window.qsdb.claimPendingForUser(candidate.id, userId)) {
              candidate.userId = userId;
              claimed.push(candidate);
            }
          } catch (claimError) {
            warn('Could not assign legacy delete action id=' + candidate.id + ':', claimError);
          }
        }
      } catch (ownershipError) {
        warn('Legacy ' + group.type + ' ownership check threw:', ownershipError);
      }
    }
    return claimed;
  }

  // ── Offline image blobs ───────────────────────────────────────────────
  // Product images are binary data and must not be forced through localStorage
  // or the pending action JSON. IndexedDB can persist Blob/File values, so an
  // image gets a durable local reference and the queued product carries only
  // that reference. The blob is uploaded when connectivity returns.
  async function putPendingImage(record) {
    if (!record || !record.id || !record.blob) throw new Error('Invalid pending image');
    var db = await getDb();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction([IMAGE_STORE_NAME], 'readwrite');
      tx.objectStore(IMAGE_STORE_NAME).put(record);
      tx.oncomplete = function () { resolve(record.id); };
      tx.onerror = function (ev) { reject(ev.target.error); };
      tx.onabort = function (ev) { reject(ev.target.error || new Error('Image storage transaction aborted')); };
    });
  }

  async function getPendingImage(id) {
    if (!id) return null;
    var db = await getDb();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction([IMAGE_STORE_NAME], 'readonly');
      var req = tx.objectStore(IMAGE_STORE_NAME).get(id);
      req.onsuccess = function () { resolve(req.result || null); };
      req.onerror = function (ev) { reject(ev.target.error); };
    });
  }

  async function clearPendingImage(id) {
    if (!id) return;
    var db = await getDb();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction([IMAGE_STORE_NAME], 'readwrite');
      var req = tx.objectStore(IMAGE_STORE_NAME).delete(id);
      req.onsuccess = function () { resolve(); };
      req.onerror = function (ev) { reject(ev.target.error); };
    });
  }

  // Atomically rebase queued edits away from a staged Blob before deleting it.
  // If the transaction aborts, both the queue references and Blob are retained.
  async function finalizePendingImageHandoff(userId, productId, imageRef, publicUrl) {
    if (!userId || !productId || !imageRef) throw new Error('Invalid pending image handoff');
    var db = await getDb();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction([STORE_NAME, IMAGE_STORE_NAME], 'readwrite');
      var queue = tx.objectStore(STORE_NAME);
      var images = tx.objectStore(IMAGE_STORE_NAME);
      var req = queue.getAll();
      var rewritten = 0;
      var retained = true;
      req.onsuccess = function () {
        var rows = req.result || [];
        rows.forEach(function (action) {
          if (!action || String(action.userId || '') !== String(userId) ||
              !action.item || String(action.item.id || '') !== String(productId) ||
              !['addProduct', 'updateProduct'].includes(action.type)) return;
          var item = action.item;
          var refs = item.localImageRefs || {};
          var nextRefs = Object.assign({}, refs);
          var changed = false;
          if (publicUrl && String(refs.img1 || '') === String(imageRef)) {
            item = Object.assign({}, item, { image: publicUrl }); nextRefs.img1 = null; changed = true;
          }
          if (publicUrl && String(refs.img2 || '') === String(imageRef)) {
            item = Object.assign({}, item, { image2: publicUrl }); nextRefs.img2 = null; changed = true;
          }
          if (changed) item.localImageRefs = nextRefs.img1 || nextRefs.img2 ? nextRefs : null;
          if (Array.isArray(item.supersededLocalImageRefs) &&
              item.supersededLocalImageRefs.some(function (ref) { return String(ref) === String(imageRef); })) {
            item.supersededLocalImageRefs = item.supersededLocalImageRefs.filter(function (ref) {
              return String(ref) !== String(imageRef);
            });
            changed = true;
          }
          if (changed) { action.item = item; queue.put(action); rewritten++; }
        });
        retained = rows.some(function (action) {
          if (!action || !action.item) return false;
          var refs = action.item.localImageRefs || {};
          return String(refs.img1 || '') === String(imageRef) ||
            String(refs.img2 || '') === String(imageRef) ||
            (Array.isArray(action.item.supersededLocalImageRefs) &&
              action.item.supersededLocalImageRefs.some(function (ref) { return String(ref) === String(imageRef); }));
        });
        if (!retained) images.delete(imageRef);
      };
      req.onerror = function (ev) { try { tx.abort(); } catch (_) {} reject(ev.target.error); };
      tx.oncomplete = function () { resolve({ rewritten: rewritten, cleared: !retained }); };
      tx.onerror = function (ev) { reject(ev.target.error || tx.error || new Error('Pending image handoff failed')); };
      tx.onabort = function (ev) { reject(ev.target.error || tx.error || new Error('Pending image handoff was aborted')); };
    });
  }

  async function getAllPendingImages() {
    var db = await getDb();
    return new Promise(function (resolve, reject) {
      var tx = db.transaction([IMAGE_STORE_NAME], 'readonly');
      var req = tx.objectStore(IMAGE_STORE_NAME).getAll();
      req.onsuccess = function () { resolve(req.result || []); };
      req.onerror = function (ev) { reject(ev.target.error); };
    });
  }

  // ── Public API ───────────────────────────────────────────────────────
  var qsdb = {

    putPendingImage: putPendingImage,
    getPendingImage: getPendingImage,
    getAllPendingImages: getAllPendingImages,
    clearPendingImage: clearPendingImage,
    finalizePendingImageHandoff: finalizePendingImageHandoff,

    // Persist a related set of mutations in one IndexedDB transaction. CSV imports
    // use this so a storage failure cannot leave a half-queued batch to be retried.
    addPendingChanges: async function (actions) {
      if (!Array.isArray(actions) || actions.length === 0) return [];
      var ownerId = getQueueOwnerId();
      var storedActions = actions.map(function (action, index) {
        var err = validateAction(action);
        if (err) throw new Error('Batch action ' + (index + 1) + ' is invalid: ' + err);
        var storedAction = Object.assign({}, action);
        if (ownerId) storedAction.userId = ownerId;
        return storedAction;
      });

      // One in-flight marker covers the whole transaction, so reconciliation
      // cannot snapshot a partial import while IndexedDB is committing it.
      pendingQueueWriteCount += 1;
      var queueWriteFinished = false;
      function finishQueueWrite() {
        if (queueWriteFinished) return;
        queueWriteFinished = true;
        finishPendingQueueWrite();
      }

      try {
        var db = await getDb();
        return await new Promise(function (resolve, reject) {
          var tx;
          try {
            tx = db.transaction([STORE_NAME], 'readwrite');
          } catch (transactionError) {
            finishQueueWrite();
            reject(transactionError);
            return;
          }
          var store = tx.objectStore(STORE_NAME);
          var addedIds = new Array(storedActions.length);
          var transactionError = null;
          tx.oncomplete = function () {
            try { if (navigator.onLine) schedulePendingSync(); }
            catch (scheduleError) { warn('Could not schedule sync after batch queue commit:', scheduleError); }
            finishQueueWrite();
            resolve(addedIds);
          };
          tx.onerror = function (ev) {
            transactionError = transactionError || (ev && ev.target && ev.target.error) || tx.error || null;
          };
          tx.onabort = function () {
            finishQueueWrite();
            reject(transactionError || tx.error || new Error('Pending batch transaction was aborted.'));
          };

          try {
            storedActions.forEach(function (storedAction, index) {
              var req = store.add(storedAction);
              req.onsuccess = function () {
                addedIds[index] = req.result;
                if (isSyncing) syncAgainRequested = true;
              };
              req.onerror = function (ev) {
                transactionError = ev && ev.target && ev.target.error
                  ? ev.target.error : new Error('Pending batch request failed.');
              };
            });
          } catch (enqueueError) {
            transactionError = enqueueError;
            try { tx.abort(); }
            catch (_) {
              finishQueueWrite();
              reject(enqueueError);
            }
          }
        });
      } catch (queueError) {
        finishQueueWrite();
        throw queueError;
      }
    },

    addPendingChange: async function (action) {
      var err = validateAction(action);
      if (err) { warn('addPendingChange rejected:', err); return null; }
      // Bind every new offline action to the account that created it. The queue
      // survives sign-out, but another vendor must never inherit its writes.
      var storedAction = Object.assign({}, action);
      var ownerId = getQueueOwnerId();
      if (ownerId) storedAction.userId = ownerId;

      // Mark the queue write as in-flight BEFORE awaiting IndexedDB open. A cloud
      // reconciliation must not snapshot the queue in the gap between a local
      // optimistic mutation and this write being committed.
      pendingQueueWriteCount += 1;
      var queueWriteFinished = false;
      function finishQueueWrite() {
        if (queueWriteFinished) return;
        queueWriteFinished = true;
        finishPendingQueueWrite();
      }

      try {
        var db = await getDb();
        return await new Promise(function (resolve, reject) {
          var tx;
          try {
            tx = db.transaction([STORE_NAME], 'readwrite');
          } catch (transactionError) {
            finishQueueWrite();
            reject(transactionError);
            return;
          }
          var store = tx.objectStore(STORE_NAME);
          var req = store.add(storedAction);
          var addedId = null;
          req.onsuccess = function () {
            addedId = req.result;
            // If a vendor edits while a push is already running, the active batch
            // may have taken its snapshot before this row existed. Request one more
            // pass after that batch settles so the new action is not stranded.
            if (isSyncing) syncAgainRequested = true;
          };
          req.onerror = function (ev) {
            console.error('[qsdb] addPendingChange failed:', ev.target.error);
            finishQueueWrite();
            reject(ev.target.error || new Error('Pending change request failed.'));
          };
          tx.oncomplete = function () {
            if (navigator.onLine) schedulePendingSync();
            finishQueueWrite();
            resolve(addedId);
          };
          tx.onerror = function (ev) {
            console.error('[qsdb] addPendingChange transaction failed:', ev.target.error);
            finishQueueWrite();
            reject(ev.target.error || new Error('Pending change transaction failed.'));
          };
          tx.onabort = function () {
            finishQueueWrite();
            reject(new Error('Pending change transaction was aborted.'));
          };
        });
      } catch (queueError) {
        finishQueueWrite();
        throw queueError;
      }
    },
    getStablePending: getStablePendingActions,
    waitForPendingQueueWrites: waitForPendingQueueWrites,

    getAllPending: async function (userId) {
      var db = await getDb();
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([STORE_NAME], 'readonly');
        var store = tx.objectStore(STORE_NAME);
        var req = store.getAll();
        req.onsuccess = function () {
          var rows = req.result || [];
          resolve(userId ? rows.filter(function (action) { return action && action.userId === userId; }) : rows);
        };
        req.onerror   = function (ev) {
          console.error('[qsdb] getAllPending failed:', ev.target.error);
          reject(ev.target.error);
        };
      });
    },

    markPendingConflict: async function (id, details) {
      var db = await getDb();
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([STORE_NAME], 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.get(id);
        req.onsuccess = function () {
          var action = req.result;
          if (!action) { resolve(false); return; }
          action.conflict = true;
          action.conflictAt = Date.now();
          action.conflictDetails = details || null;
          var put = store.put(action);
          put.onsuccess = function () { resolve(true); };
          put.onerror = function (ev) { reject(ev.target.error); };
        };
        req.onerror = function (ev) { reject(ev.target.error); };
      });
    },

    claimPendingForUser: async function (id, userId) {
      if (!userId) return false;
      var db = await getDb();
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([STORE_NAME], 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.get(id);
        req.onsuccess = function () {
          var action = req.result;
          if (!action || action.userId) { resolve(false); return; }
          action.userId = userId;
          var put = store.put(action);
          put.onsuccess = function () { resolve(true); };
          put.onerror = function (ev) { reject(ev.target.error); };
        };
        req.onerror = function (ev) { reject(ev.target.error); };
      });
    },

    setPendingRequestId: async function (id, requestId) {
      if (!id || !requestId) return false;
      var db = await getDb();
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([STORE_NAME], 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.get(id);
        req.onsuccess = function () {
          var action = req.result;
          if (!action) { resolve(false); return; }
          action.item = Object.assign({}, action.item, { requestId: requestId });
          var put = store.put(action);
          put.onsuccess = function () { resolve(true); };
          put.onerror = function (ev) { reject(ev.target.error); };
        };
        req.onerror = function (ev) { reject(ev.target.error); };
      });
    },

    setPendingExpectedUpdatedAt: async function (id, expectedUpdatedAt) {
      if (!id || expectedUpdatedAt == null || !isFinite(Number(expectedUpdatedAt))) return false;
      var db = await getDb();
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([STORE_NAME], 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.get(id);
        req.onsuccess = function () {
          var action = req.result;
          if (!action) { resolve(false); return; }
          action.item = Object.assign({}, action.item, { expectedUpdatedAt: Number(expectedUpdatedAt) });
          var put = store.put(action);
          put.onsuccess = function () { resolve(true); };
          put.onerror = function (ev) { reject(ev.target.error); };
        };
        req.onerror = function (ev) { reject(ev.target.error); };
      });
    },

    clearPending: async function (id) {
      var db = await getDb();
      return new Promise(function (resolve, reject) {
        var tx = db.transaction([STORE_NAME], 'readwrite');
        var store = tx.objectStore(STORE_NAME);
        var req = store.delete(id);
        req.onsuccess = function () { resolve(); };
        req.onerror   = function (ev) {
          console.error('[qsdb] clearPending failed:', ev.target.error);
          reject(ev.target.error);
        };
      });
    }

  };

  // Only rows explicitly reported as applied may acknowledge their queue
  // action or any older coalesced siblings. Rejected/omitted rows stay queued.
  function collectConfirmedProductApplications(productRows, actionIds, rpcRows, supersededByProductId) {
    var rows = [];
    var confirmedActionIds = [];
    var doneActionIds = [];
    (rpcRows || []).forEach(function (result) {
      if (!result || result.status !== 'applied') return;
      var index = (productRows || []).findIndex(function (row) {
        return row && String(row.id) === String(result.id);
      });
      if (index < 0) return;
      rows.push(productRows[index]);
      if (actionIds && actionIds[index] != null) {
        confirmedActionIds.push(actionIds[index]);
        doneActionIds.push(actionIds[index]);
      }
      var superseded = supersededByProductId && supersededByProductId[String(result.id)];
      if (Array.isArray(superseded)) doneActionIds = doneActionIds.concat(superseded);
    });
    return { rows: rows, actionIds: confirmedActionIds, doneActionIds: doneActionIds };
  }

  // A product upsert can finish after a newer edit/delete was queued while its
  // RPC was in flight. Rebase those follow-up actions to the returned server
  // version so the next serial pass preserves the user's final intent.
  async function rebaseQueuedProductActionsAfterApply(userId, productId, appliedActionId, serverMs, productDeleteActions, assertAccount) {
    if (!serverMs || appliedActionId == null) return;
    var remaining = await getStablePendingActions(userId);
    assertAccount();
    var rebasedIds = new Set();
    for (var i = 0; i < remaining.length; i++) {
      var action = remaining[i];
      if (!action || !['updateProduct', 'removeProduct'].includes(action.type) ||
          String(action.item && action.item.id) !== String(productId) ||
          Number(action.id) <= Number(appliedActionId)) continue;
      await window.qsdb.setPendingExpectedUpdatedAt(action.id, serverMs);
      assertAccount();
      rebasedIds.add(Number(action.id));
      if (action.type === 'removeProduct') {
        for (var di = 0; di < productDeleteActions.length; di++) {
          if (Number(productDeleteActions[di].id) === Number(action.id)) {
            productDeleteActions[di].item = Object.assign({}, productDeleteActions[di].item, { expectedUpdatedAt: serverMs });
          }
        }
      }
    }
    // Deletes already present in the initial batch also execute after the
    // upsert group, so they must use the version produced by that upsert.
    for (var pdi = 0; pdi < productDeleteActions.length; pdi++) {
      var deletion = productDeleteActions[pdi];
      if (String(deletion.item && deletion.item.id) !== String(productId)) continue;
      deletion.item = Object.assign({}, deletion.item, { expectedUpdatedAt: serverMs });
      if (!rebasedIds.has(Number(deletion.id))) {
        await window.qsdb.setPendingExpectedUpdatedAt(deletion.id, serverMs);
        assertAccount();
        rebasedIds.add(Number(deletion.id));
      }
    }
  }

  // Coalesce manual and automatic callers onto the same in-flight push. A caller
  // must never interpret "another sync is running" as a successful upload.
  var syncInFlightPromise = null;
  var syncAgainRequested = false;

  async function syncPendingToSupabase() {
    if (syncInFlightPromise) {
      log('Sync already running — awaiting the active result.');
      return syncInFlightPromise;
    }
    syncInFlightPromise = (async function () {
      var result;
      do {
        syncAgainRequested = false;
        result = await syncPendingToSupabaseInternal();
      } while (syncAgainRequested && navigator.onLine);
      return result;
    })();
    try {
      var result = await syncInFlightPromise;
      if (result && result.ok) {
        syncRetryAttempt = 0;
        if (syncRetryTimer) clearTimeout(syncRetryTimer);
        syncRetryTimer = null;
      } else if (result && result.retryable) schedulePendingRetry();
      return result;
    } finally {
      syncInFlightPromise = null;
      syncAgainRequested = false;
    }
  }

  // Patch same-origin public storefront snapshots only after the atomic
  // products + vendor-listings RPC succeeds. localStorage.setItem replaces each
  // snapshot atomically; no unrelated products or cache entries are rewritten.
  function patchCatalogSnapshotsForVendor(userId, rows) {
    if (!userId || !Array.isArray(rows) || !rows.length) return;
    var prefix = 'qs_catalog_cache_v1:';
    try {
      var keys = [];
      for (var ki = 0; ki < localStorage.length; ki++) {
        var key = localStorage.key(ki);
        if (key && key.indexOf(prefix) === 0) keys.push(key);
      }
      keys.forEach(function (key) {
        try {
          var snapshot = JSON.parse(localStorage.getItem(key) || 'null');
          if (!snapshot || snapshot.version !== 1 ||
              String(snapshot.storeId || '') !== String(userId) ||
              !Array.isArray(snapshot.products) || !Array.isArray(snapshot.meta)) return;
          var products = snapshot.products.slice();
          var meta = snapshot.meta.slice();
          var changed = false;
          rows.forEach(function (row) {
            if (!row || !row.id) return;
            var id = String(row.id);
            var productIndex = products.findIndex(function (p) { return p && String(p.id) === id; });
            var metaIndex = meta.findIndex(function (m) { return m && String(m.id) === id; });
            var inStock = Number(row.qty || 0) > 0;
            if (!inStock) {
              if (productIndex !== -1) { products.splice(productIndex, 1); changed = true; }
              if (metaIndex !== -1) { meta.splice(metaIndex, 1); changed = true; }
              return;
            }
            var product = {
              id: row.id, user_id: row.user_id, name: row.name, price: row.price,
              qty: row.qty, category: row.category, image_url: row.image_url,
              image_url2: row.image_url2, icon: row.icon, description: row.description
            };
            if (productIndex === -1) products.push(product);
            else products[productIndex] = Object.assign({}, products[productIndex], product);
            var fingerprint = {
              id: id, updatedAt: row.updated_at || null, qty: Number(row.qty || 0)
            };
            if (metaIndex === -1) meta.push(fingerprint);
            else meta[metaIndex] = fingerprint;
            changed = true;
          });
          if (!changed) return;
          snapshot.products = products;
          snapshot.meta = meta;
          snapshot.savedAt = Date.now();
          localStorage.setItem(key, JSON.stringify(snapshot));
        } catch (cacheError) {
          warn('Could not patch storefront snapshot ' + key + ':', cacheError);
        }
      });
    } catch (e) {
      warn('Storefront snapshot patch failed:', e);
    }
  }

  // ── syncPendingToSupabase (BATCHED) ──────────────────────────────────
  async function syncPendingToSupabaseInternal() {

    if (isSyncing) { log('Sync in progress — refusing a duplicate push.'); return { ok: false, skipped: true, reason: 'already-syncing' }; }
    if (!navigator.onLine) { log('Offline — push not completed; changes remain queued.'); return { ok: false, skipped: true, reason: 'offline', failedBatches: ['offline'] }; }

    isSyncing = true;
    log('Sync started.');

    // Callers (btnSyncNow, syncCloudData) need to know whether this actually
    // succeeded instead of assuming it did — every failure below is recorded
    // here instead of only console-logged, and reported in the return value.
    var failedBatches = [];
    var transientFailures = [];
    var fatalError = null;

    function isTransientSyncError(error) {
      if (!error) return false;
      var status = Number(error.status || error.statusCode || 0);
      if (status === 408 || status === 425 || status === 429 || status >= 500) return true;
      var code = String(error.code || '').toUpperCase();
      if (/^(08|53|57P01|57P02|57P03)/.test(code)) return true;
      var message = String(error.message || error).toLowerCase();
      return message.indexOf('network') !== -1 ||
        message.indexOf('failed to fetch') !== -1 ||
        message.indexOf('fetch failed') !== -1 ||
        message.indexOf('timeout') !== -1 ||
        message.indexOf('timed out') !== -1 ||
        message.indexOf('connection') !== -1 ||
        message.indexOf('offline') !== -1 ||
        message.indexOf('aborted') !== -1;
    }

    function recordFailedBatch(label, error) {
      if (failedBatches.indexOf(label) === -1) failedBatches.push(label);
      if (isTransientSyncError(error) && transientFailures.indexOf(label) === -1) {
        transientFailures.push(label);
      }
    }

    try {
      var sb = await waitForSupabaseReady(3000);
      if (!sb || !sb.client) { warn('Supabase not ready — deferred.'); isSyncing = false; return { ok: false, skipped: true, reason: 'not-ready' }; }
      // __QS_SUPABASE is frozen so sb.user is always null. Use the authoritative
      // app identity before reading the queue so actions are scoped to this vendor.
      var user = (window.__QS_APP && typeof window.__QS_APP.getUser === 'function')
        ? window.__QS_APP.getUser()
        : sb.user;
      if (!user || !user.id) { warn('No user — deferred.'); isSyncing = false; return { ok: false, skipped: true, reason: 'no-user' }; }
      var userId = String(user.id);
      var supabase = sb.client;
      function assertCurrentSyncAccount() {
        var activeUser = window.__QS_APP && typeof window.__QS_APP.getUser === 'function'
          ? window.__QS_APP.getUser() : null;
        if (!activeUser || String(activeUser.id || '') !== userId) {
          var accountChangedError = new Error('The signed-in account changed during sync. Pending changes were preserved for the original vendor.');
          accountChangedError.code = 'QS_ACCOUNT_CHANGED';
          throw accountChangedError;
        }
      }
      function rethrowAccountChanged(error) {
        if (error && error.code === 'QS_ACCOUNT_CHANGED') throw error;
      }
      var allPending = await getStablePendingActions();
      assertCurrentSyncAccount();
      var pending = (allPending || []).filter(function (action) {
        return action && action.userId === userId && !action.conflict;
      });

      // Safely migrate legacy rows only when their entity is present in the
      // current account's local snapshot. Never send unowned rows blindly.
      var legacyPending = (allPending || []).filter(function (action) {
        return action && !action.userId;
      });
      var localState = null;
      try {
        localState = window.__QS_APP && typeof window.__QS_APP.getState === 'function'
          ? window.__QS_APP.getState()
          : null;
      } catch (_) {}
      var claimedLegacy = [];
      for (var li = 0; li < legacyPending.length; li++) {
        var legacyAction = legacyPending[li];
        if (!legacyActionMatchesCurrentState(legacyAction, localState)) continue;
        try {
          if (await window.qsdb.claimPendingForUser(legacyAction.id, userId)) {
            legacyAction.userId = userId;
            claimedLegacy.push(legacyAction);
          }
        } catch (claimError) {
          warn('Could not assign legacy pending action id=' + legacyAction.id + ':', claimError);
        }
      }
      // Deleted entities are absent from localState. Claim their old queue rows
      // only after a user-scoped RLS query proves the cloud row belongs to userId.
      var claimedLegacyDeletes = await claimLegacyDeleteActions(legacyPending, supabase, userId);
      claimedLegacy = claimedLegacy.concat(claimedLegacyDeletes);
      pending = pending.concat(claimedLegacy);
      var unassignedPending = legacyPending.length - claimedLegacy.length;
      if (!pending.length) {
        if (unassignedPending > 0) {
          // These rows predate durable queue ownership. They remain quarantined
          // because ownership cannot be proven, but they are not current-account
          // writes and therefore must not make a successful sync look failed.
          log('No current-account pending actions. Preserving ' + unassignedPending +
            ' unassigned legacy queue row(s) without sending them.');
          isSyncing = false;
          return { ok: true, skipped: true, reason: 'nothing-pending',
            warning: 'unassigned-pending', unassignedPending: unassignedPending };
        }
        log('Nothing pending for this account. Other vendors\' queued actions are untouched.');
        isSyncing = false;
        return { ok: true, skipped: true, reason: 'nothing-pending' };
      }
      log('Pending actions for current account:', pending.length, '/ Unassigned legacy:', unassignedPending);

      // ── Group by type ──────────────────────────────────────────────
      var productUpsertRows   = []; var productUpsertActIds = [];
      var productImageRefs  = [];
      var productDeleteActions = []; var productDeleteActIds = [];
      var saleInsertRows      = []; var saleInsertActIds    = [];
      var saleDeleteIds       = []; var saleDeleteActIds    = [];
      var noteUpsertRows      = []; var noteUpsertActIds    = [];
      var noteDeleteActions  = []; var noteDeleteActIds    = [];
      var noteUpsertActionIdsByNote = Object.create(null);
      var stockSerial         = [];
      var saleIntentSerial    = [];
      var saleReverseSerial   = [];
      var invalidActIds       = [];

      pending.forEach(function (act) {
        var err = validateAction(act);
        if (err) { warn('Dropping invalid action id=' + act.id + ':', err); invalidActIds.push(act.id); return; }

        switch (act.type) {
          case 'addProduct':
          case 'updateProduct': {
            var p = sanitiseProduct(act.item);
            productUpsertRows.push({
              id: p.id, user_id: userId,
              name: p.name, barcode: p.barcode || null,
              description: p.description || null,
              price: p.price, cost: p.cost, qty: p.qty,
              category: p.category,
              image_url:  p.image  || null,
              image_url2: p.image2 || null,
              icon: p.icon || null,
              canonical_id: p.canonicalId || null,
              created_at: new Date(p.createdAt).toISOString(),
              updated_at: new Date(p.updatedAt || p.createdAt).toISOString(),
              expected_updated_at: p.expectedUpdatedAt != null
                ? new Date(p.expectedUpdatedAt).toISOString() : null,
              stock_delta: p.stockDelta != null ? Math.trunc(Number(p.stockDelta)) : null
            });
            productImageRefs.push({
              actionId: act.id,
              productId: p.id,
              refs: p.localImageRefs || null,
              supersededRefs: Array.isArray(act.item.supersededLocalImageRefs)
                ? act.item.supersededLocalImageRefs.filter(Boolean) : []
            });
            productUpsertActIds.push(act.id);
            break;
          }
          case 'removeProduct': {
            productDeleteActions.push(act);
            productDeleteActIds.push(act.id);
            break;
          }
          case 'addSale': {
            var s = sanitiseSale(act.item);
            saleIntentSerial.push(act);
            break;
          }
          case 'removeSale': {
            saleReverseSerial.push(act);
            break;
          }
          case 'addNote':
          case 'updateNote': {
            var n = act.item;
            var noteId = String(n.id || '').slice(0, 64);
            noteUpsertRows.push({
              id:         noteId,
              user_id:    userId,
              title:      n.title ? String(n.title).slice(0, 200) : null,
              content:    String(n.content || '').slice(0, 10000),
              created_at: n.ts ? new Date(n.ts).toISOString() : new Date().toISOString(),
              expected_updated_at: n.expectedUpdatedAt != null
                ? new Date(Number(n.expectedUpdatedAt)).toISOString() : null,
              request_id: null
            });
            noteUpsertActIds.push(act.id);
            if (!noteUpsertActionIdsByNote[noteId]) noteUpsertActionIdsByNote[noteId] = [];
            noteUpsertActionIdsByNote[noteId].push(act.id);
            break;
          }
          case 'removeNote': {
            noteDeleteActions.push(act);
            noteDeleteActIds.push(act.id);
            break;
          }
          case 'addStock':
          case 'adjustStock': {
            var addProductId = String(act.item.productId || '').slice(0, 64);
            if (!/^[a-zA-Z0-9_\-]{1,64}$/.test(addProductId)) {
              warn('addStock: invalid productId, skipping action id=' + act.id);
              invalidActIds.push(act.id);
              break;
            }
            stockSerial.push(act);
            break;
          }
        }
      });

      // Drop invalid actions from queue immediately
      for (var ii = 0; ii < invalidActIds.length; ii++) {
        try { await window.qsdb.clearPending(invalidActIds[ii]); } catch (_) {}
      }

      var doneActIds = [];
      var productSupersededActIdsById = Object.create(null);
      var latestProductRowById = Object.create(null);
      var noteSupersededActIds = [];

      // ── Product upserts ──────────────────────────────────────────
      if (productUpsertRows.length > 0) {
        // Deduplicate by product id before touching Storage. Only the newest
      // queued edit for a product is allowed to upload/commit; older queued
      // images must not be uploaded and then orphaned.
      var seenProductIds = Object.create(null);
      var latestProductImageEntryById = Object.create(null);
      for (var pi = productUpsertRows.length - 1; pi >= 0; pi--) {
        var dedupeProductId = String(productUpsertRows[pi].id);
        if (seenProductIds[dedupeProductId]) {
          if (!productSupersededActIdsById[dedupeProductId]) productSupersededActIdsById[dedupeProductId] = [];
          productSupersededActIdsById[dedupeProductId].push(productUpsertActIds[pi]);
          var latestProductRow = latestProductRowById[dedupeProductId];
          var olderStockDelta = productUpsertRows[pi].stock_delta;
          if (latestProductRow && latestProductRow.expected_updated_at != null &&
              latestProductRow.stock_delta != null && olderStockDelta != null &&
              isFinite(Number(olderStockDelta))) {
            latestProductRow.stock_delta = Number(latestProductRow.stock_delta) + Number(olderStockDelta);
          }
          // Preserve cleanup references from every superseded offline edit. The
          // newest row is the only one uploaded, but older blobs must be released
          // after that newest row is confirmed.
          var olderImageEntry = productImageRefs[pi] || {};
          var latestImageEntry = latestProductImageEntryById[dedupeProductId] || {};
          var mergedSupersededRefs = (latestImageEntry.supersededRefs || []).slice();
          var olderRefs = olderImageEntry.refs || {};
          mergedSupersededRefs.push(olderRefs.img1, olderRefs.img2);
          mergedSupersededRefs = mergedSupersededRefs.concat(olderImageEntry.supersededRefs || []);
          var finalRefs = latestImageEntry.refs || {};
          latestImageEntry.supersededRefs = Array.from(new Set(mergedSupersededRefs.filter(function (ref) {
            return ref && ref !== finalRefs.img1 && ref !== finalRefs.img2;
          })));
          productUpsertRows.splice(pi, 1);
          productUpsertActIds.splice(pi, 1);
          productImageRefs.splice(pi, 1);
        } else {
          seenProductIds[dedupeProductId] = true;
          latestProductRowById[dedupeProductId] = productUpsertRows[pi];
          latestProductImageEntryById[dedupeProductId] = productImageRefs[pi] || {};
        }
      }

      // Resolve offline image blobs before the product RPC. Keep the Blob in
      // IndexedDB until the product RPC confirms this exact row was applied.
      // This prevents a conflict/network error from leaving the queued product
      // pointing at an already-deleted local image.
      for (var iri = 0; iri < productImageRefs.length; iri++) {
        var imageRefEntry = productImageRefs[iri];
        var refs = imageRefEntry.refs || {};
        for (var imageSlot of ['img1', 'img2']) {
          var imageRefId = refs[imageSlot];
          if (!imageRefId) continue;
          try {
            assertCurrentSyncAccount();
            var pendingImage = await getPendingImage(imageRefId);
            assertCurrentSyncAccount();
            if (!pendingImage || !pendingImage.blob) {
              throw new Error('Offline image data is no longer available on this device.');
            }
            if (!pendingImage.userId || String(pendingImage.userId) !== String(userId)) {
              throw new Error('This image was prepared under a different account. Re-select it while signed in to this vendor account.');
            }
            var imagePath = pendingImage.path;
            assertCurrentSyncAccount();
            var uploadResult = await supabase.storage.from('user_images').upload(
              imagePath, pendingImage.blob,
              { contentType: pendingImage.contentType || 'image/jpeg', upsert: true }
            );
            assertCurrentSyncAccount();
            if (uploadResult.error) throw uploadResult.error;
            var publicUrlResult = supabase.storage.from('user_images').getPublicUrl(imagePath);
            var publicUrl = publicUrlResult && publicUrlResult.data && publicUrlResult.data.publicUrl;
            if (!publicUrl) throw new Error('Image upload succeeded but no public URL was returned.');
            var rowIndex = productUpsertRows.findIndex(function (row) {
              return String(row.id) === String(imageRefEntry.productId);
            });
            if (rowIndex !== -1) {
              if (imageSlot === 'img1') productUpsertRows[rowIndex].image_url = publicUrl;
              else productUpsertRows[rowIndex].image_url2 = publicUrl;
            }
          } catch (imageError) {
            rethrowAccountChanged(imageError);
            console.error('[qsdb] Offline image upload failed:', imageError);
            recordFailedBatch('product-images', imageError);
            var failedRowIndex = productUpsertRows.findIndex(function (row) {
              return String(row.id) === String(imageRefEntry.productId);
            });
            if (failedRowIndex !== -1) {
              productUpsertRows.splice(failedRowIndex, 1);
              productUpsertActIds.splice(failedRowIndex, 1);
              productImageRefs.splice(iri, 1);
              iri--;
            }
            break;
          }
        }
      }
        log('Product upsert batch:', productUpsertRows.length);
        try {
          // One DB transaction now owns both product truth and its marketplace
          // mapping. A successful sync can no longer leave one side updated
          // while the other side silently fails.
          assertCurrentSyncAccount();
          var r1 = await supabase.rpc('qs_upsert_products_and_listings_v3', { rows: productUpsertRows });
          assertCurrentSyncAccount();
          var batchErrorCode = String(r1.error && r1.error.code || '').toUpperCase();
          var isolatableBatchError = /^(23502|23503|23505|23514|22023|P0001)$/.test(batchErrorCode);
          if (r1.error && isolatableBatchError && !isTransientSyncError(r1.error)) {
            var isolatedRows = [];
            for (var isolatedIndex = 0; isolatedIndex < productUpsertRows.length; isolatedIndex++) {
              assertCurrentSyncAccount();
              var isolatedResult = await supabase.rpc('qs_upsert_products_and_listings_v3', { rows: [productUpsertRows[isolatedIndex]] });
              assertCurrentSyncAccount();
              if (isolatedResult.error) {
                recordFailedBatch('product:' + String(productUpsertRows[isolatedIndex].id), isolatedResult.error);
                if (isTransientSyncError(isolatedResult.error)) break;
                continue;
              }
              isolatedRows = isolatedRows.concat(Array.isArray(isolatedResult.data) ? isolatedResult.data : []);
            }
            r1 = { data: isolatedRows, error: null };
          }
          if (r1.error) { console.error('[qsdb] Product upsert failed:', r1.error); recordFailedBatch('products', r1.error); }
          else {
            var rpcRows = Array.isArray(r1.data) ? r1.data : [];
            var confirmedProductRows = [];
            var confirmedProductActIds = [];
            var conflictIds = new Set(rpcRows.filter(function (row) {
              return row && row.status === 'conflict';
            }).map(function (row) { return String(row.id); }));
            if (conflictIds.size) {
              failedBatches.push('product-conflicts');
              for (var cpi = productUpsertRows.length - 1; cpi >= 0; cpi--) {
                if (!conflictIds.has(String(productUpsertRows[cpi].id))) continue;
                var conflictActId = productUpsertActIds[cpi];
                var conflictRow = rpcRows.find(function (row) {
                  return row && String(row.id) === String(productUpsertRows[cpi].id);
                });
                try {
                  await window.qsdb.markPendingConflict(conflictActId, {
                    serverUpdatedAt: conflictRow && conflictRow.server_updated_at || null
                  });
                  assertCurrentSyncAccount();
                  var conflictServerMs = conflictRow && conflictRow.server_updated_at
                    ? Date.parse(conflictRow.server_updated_at) : null;
                  if (window.__QS_APP && typeof window.__QS_APP.updateProduct === 'function') {
                    window.__QS_APP.updateProduct(productUpsertRows[cpi].id, {
                      serverUpdatedAt: conflictServerMs || null, syncConflict: true
                    });
                  }
                } catch (markConflictError) {
                  rethrowAccountChanged(markConflictError);
                  warn('Could not mark product conflict id=' + conflictActId + ':', markConflictError);
                }
                productUpsertActIds.splice(cpi, 1);
                productUpsertRows.splice(cpi, 1);
              }
              try {
                if (window.__QS_APP && typeof window.__QS_APP.toast === 'function') {
                  window.__QS_APP.toast('A product changed on another device. Your edit was kept locally and needs review before it can replace the newer version.', 'warning', 6000);
                }
              } catch (_) {}
            }
            // The RPC transaction is authoritative for both the product row
            // and its public vendor listing. Mirror only those confirmed rows
            // into same-device storefront snapshots before clearing the queue.
            // Advance the local product to the server version returned by
            // the atomic RPC. This also replaces any temporary offline object URL
            // with the durable Storage URL and makes the next edit use the correct
            // optimistic-concurrency base.
            for (var sri = 0; sri < rpcRows.length; sri++) {
              var appliedRow = rpcRows[sri];
              if (!appliedRow || appliedRow.status !== 'applied') continue;
              var localProduct = productUpsertRows.find(function (row) {
                return row && String(row.id) === String(appliedRow.id);
              });
              var serverMs = appliedRow.server_updated_at
                ? Date.parse(appliedRow.server_updated_at) : null;
              var appliedProductIndex = productUpsertRows.findIndex(function (row) { return row && String(row.id) === String(appliedRow.id); });
              var appliedActionId = appliedProductIndex >= 0 ? productUpsertActIds[appliedProductIndex] : null;
              // Publish the authoritative server version to local state before
              // awaiting queue rebases. A delete/edit queued during those IDB
              // awaits will then capture this version via serverUpdatedAt.
              try {
                if (window.__QS_APP && typeof window.__QS_APP.updateProduct === 'function') {
                  var currentProducts = window.__QS_APP.getState && window.__QS_APP.getState().products;
                  var currentProduct = Array.isArray(currentProducts) ? currentProducts.find(function (p) { return String(p.id) === String(appliedRow.id); }) : null;
                  var queuedLocalMs = localProduct && localProduct.updated_at ? Date.parse(localProduct.updated_at) : 0;
                  var hasNewerLocalEdit = !!(currentProduct && Number(currentProduct.updatedAt || 0) > Number(queuedLocalMs || 0));
                  var serverPatch = { serverUpdatedAt: serverMs };
                  if (!hasNewerLocalEdit) Object.assign(serverPatch, {
                    updatedAt: serverMs || queuedLocalMs || Date.now(),
                    image: localProduct && localProduct.image_url ? localProduct.image_url : null,
                    image2: localProduct && localProduct.image_url2 ? localProduct.image_url2 : null,
                    localImageRefs: null
                  });
                  window.__QS_APP.updateProduct(appliedRow.id, serverPatch);
                }
              } catch (localPatchError) {
                rethrowAccountChanged(localPatchError);
                warn('Could not advance local server version for product ' + appliedRow.id + ':', localPatchError);
              }
              if (serverMs && appliedActionId != null) {
                await rebaseQueuedProductActionsAfterApply(
                  userId, appliedRow.id, appliedActionId, serverMs,
                  productDeleteActions, assertCurrentSyncAccount
                );
              }

              // The Storage object is now referenced by the confirmed product
              // row. Only now is it safe to delete the durable offline Blob.
              var appliedImageRef = productImageRefs.find(function (entry) {
                return entry && String(entry.productId) === String(appliedRow.id);
              });
              var refsToClear = [];
              if (appliedImageRef && appliedImageRef.refs) {
                refsToClear = refsToClear.concat(['img1','img2'].map(function (slot) {
                  return appliedImageRef.refs[slot];
                }).filter(Boolean));
              }
              if (appliedImageRef && Array.isArray(appliedImageRef.supersededRefs)) {
                refsToClear = refsToClear.concat(appliedImageRef.supersededRefs);
              }
              for (var clearRefIndex = 0; clearRefIndex < refsToClear.length; clearRefIndex++) {
                var appliedRefId = refsToClear[clearRefIndex];
                var durableImageUrl = appliedImageRef && appliedImageRef.refs &&
                    (String(appliedImageRef.refs.img1 || '') === String(appliedRefId)
                      ? (localProduct && localProduct.image_url || null)
                      : String(appliedImageRef.refs.img2 || '') === String(appliedRefId)
                        ? (localProduct && localProduct.image_url2 || null) : null);
                // Update live state/form before the IndexedDB transaction. A
                // save event arriving while the handoff transaction is queued
                // will then capture the durable URL, never the soon-to-be-deleted
                // Blob ref. Existing queued rows are rewritten transactionally
                // below; if that transaction fails, their Blob remains intact.
                if (durableImageUrl) {
                  try {
                    if (typeof window.__QS_REBASE_PENDING_PRODUCT_IMAGE === 'function') {
                      window.__QS_REBASE_PENDING_PRODUCT_IMAGE(appliedRow.id, [appliedRefId], {
                        img1: localProduct && localProduct.image_url || null,
                        img2: localProduct && localProduct.image_url2 || null
                      });
                    }
                    if (typeof window.__QS_SYNCED_PRODUCT_IMAGES === 'function') {
                      window.__QS_SYNCED_PRODUCT_IMAGES(appliedRow.id, {
                        img1: localProduct && localProduct.image_url || null,
                        img2: localProduct && localProduct.image_url2 || null
                      }, [appliedRefId]);
                    }
                  } catch (imageFormSyncError) { warn('Could not refresh open edit form after image sync:', imageFormSyncError); }
                }
                try {
                  if (window.qsdb && typeof window.qsdb.finalizePendingImageHandoff === 'function') {
                    var handoff = await window.qsdb.finalizePendingImageHandoff(userId, appliedRow.id, appliedRefId, durableImageUrl);
                    assertCurrentSyncAccount();
                    if (handoff && handoff.cleared &&
                        typeof window.__QS_RELEASE_PENDING_IMAGE_PREVIEW === 'function') {
                      window.__QS_RELEASE_PENDING_IMAGE_PREVIEW(appliedRefId);
                    }
                  } else {
                    warn('Pending image handoff API unavailable; retaining staged image ' + appliedRefId);
                    continue;
                  }
                } catch (clearImageError) {
                  rethrowAccountChanged(clearImageError);
                  warn('Could not safely finalize confirmed offline image ' + appliedRefId + ':', clearImageError);
                }
              }
            }
            var confirmedProductApplications = collectConfirmedProductApplications(
              productUpsertRows, productUpsertActIds, rpcRows, productSupersededActIdsById
            );
            confirmedProductRows = confirmedProductApplications.rows;
            confirmedProductActIds = confirmedProductApplications.actionIds;
            patchCatalogSnapshotsForVendor(userId, confirmedProductRows);
            doneActIds = doneActIds.concat(confirmedProductApplications.doneActionIds);
            log('Product + marketplace upsert OK; storefront snapshots patched.');
          }
        } catch (e) {
          if (e && e.code === 'QS_ACCOUNT_CHANGED') throw e;
          console.error('[qsdb] Product upsert threw:', e);
          recordFailedBatch('products', e);
        }
      }

      // ── Version-aware product deletes ──────────────────────────────
      for (var pdi = 0; pdi < productDeleteActions.length; pdi++) {
        var deleteAct = productDeleteActions[pdi];
        try {
          var deleteRequestId = await ensureActionRequestId(deleteAct);
          var deleteExpectedAt = deleteAct.item.expectedUpdatedAt != null
            ? new Date(Number(deleteAct.item.expectedUpdatedAt)).toISOString() : null;
          assertCurrentSyncAccount();
          var deleteResult = await supabase.rpc('qs_delete_product_v3', {
            p_product_id: String(deleteAct.item.id),
            p_expected_updated_at: deleteExpectedAt,
            p_request_id: deleteRequestId
          });
          assertCurrentSyncAccount();
          if (deleteResult.error) throw deleteResult.error;
          var deleteRow = Array.isArray(deleteResult.data) ? deleteResult.data[0] : deleteResult.data;
          if (!deleteRow || deleteRow.status === 'conflict') {
            await window.qsdb.markPendingConflict(deleteAct.id, {
              kind: 'product-delete',
              serverUpdatedAt: deleteRow && deleteRow.server_updated_at || null
            });
            try {
              assertCurrentSyncAccount();
              var remoteProductResult = await supabase.from('products').select('*')
                .eq('id', String(deleteAct.item.id)).eq('user_id', userId).maybeSingle();
              assertCurrentSyncAccount();
              var remoteProduct = remoteProductResult.data;
              if (remoteProduct && window.__QS_APP) {
                var restoredProduct = {
                  id: remoteProduct.id, name: remoteProduct.name, barcode: remoteProduct.barcode,
                  description: remoteProduct.description, price: remoteProduct.price, cost: remoteProduct.cost,
                  qty: remoteProduct.qty, category: remoteProduct.category || 'Others',
                  image: remoteProduct.image_url, image2: remoteProduct.image_url2 || null,
                  icon: remoteProduct.icon, createdAt: remoteProduct.created_at ? Date.parse(remoteProduct.created_at) : Date.now(),
                  updatedAt: remoteProduct.updated_at ? Date.parse(remoteProduct.updated_at) : Date.now(),
                  serverUpdatedAt: remoteProduct.updated_at ? Date.parse(remoteProduct.updated_at) : null
                };
                var localProductExists = window.__QS_APP.getState().products.some(function (p) { return String(p.id) === String(restoredProduct.id); });
                if (localProductExists) window.__QS_APP.updateProduct(restoredProduct.id, restoredProduct);
                else window.__QS_APP.addProduct(restoredProduct);
              }
            } catch (restoreProductError) { rethrowAccountChanged(restoreProductError); warn('Could not restore product after delete conflict:', restoreProductError); }
            try { window.__QS_APP.toast('This product changed on another device, so the delete was stopped. The latest product has been restored.', 'warning', 6500); } catch (_) {}
            continue;
          }
          var priorProductActions = pending.filter(function (candidate) {
            return candidate && Number(candidate.id) < Number(deleteAct.id) &&
              (candidate.type === 'addProduct' || candidate.type === 'updateProduct') &&
              String(candidate.item && candidate.item.id) === String(deleteAct.item.id);
          });
          for (var priorIndex = 0; priorIndex < priorProductActions.length; priorIndex++) {
            var priorAction = priorProductActions[priorIndex];
            doneActIds.push(priorAction.id);
            var priorRefs = priorAction.item && priorAction.item.localImageRefs || {};
            for (var priorRef of [priorRefs.img1, priorRefs.img2].concat(priorAction.item && priorAction.item.supersededLocalImageRefs || []).filter(Boolean)) {
              try { await clearPendingImage(priorRef); } catch (priorImageCleanupError) { warn('Could not clear cancelled unsynced product image:', priorImageCleanupError); }
            }
          }
          doneActIds.push(deleteAct.id);
        } catch (deleteError) {
          if (deleteError && deleteError.code === 'QS_ACCOUNT_CHANGED') throw deleteError;
          console.error('[qsdb] Version-aware product delete failed:', deleteError);
          recordFailedBatch('product-delete:' + String(deleteAct.item.id), deleteError);
        }
      }

      // ── Sale inserts (upsert so retries are idempotent) ──────────
      if (saleInsertRows.length > 0) {
        log('Sale insert batch:', saleInsertRows.length);
        try {
          assertCurrentSyncAccount();
          var r3 = await supabase.from('sales')
            .upsert(saleInsertRows, { onConflict: 'id', ignoreDuplicates: true });
          assertCurrentSyncAccount();
          if (r3.error) { console.error('[qsdb] Sale insert failed:', r3.error); recordFailedBatch('sales', r3.error); }
          else { doneActIds = doneActIds.concat(saleInsertActIds); log('Sale insert OK.'); }
        } catch (e) { rethrowAccountChanged(e); console.error('[qsdb] Sale insert threw:', e); recordFailedBatch('sales', e); }
      }

      // ── Sale deletes ─────────────────────────────────────────────
      if (saleDeleteIds.length > 0) {
        log('Sale delete batch:', saleDeleteIds.length);
        try {
          assertCurrentSyncAccount();
          var r4 = await supabase.from('sales').delete()
            .in('id', saleDeleteIds).eq('user_id', userId);
          assertCurrentSyncAccount();
          if (r4.error) { console.error('[qsdb] Sale delete failed:', r4.error); recordFailedBatch('sale-deletes', r4.error); }
          else { doneActIds = doneActIds.concat(saleDeleteActIds); log('Sale delete OK.'); }
        } catch (e) { rethrowAccountChanged(e); console.error('[qsdb] Sale delete threw:', e); recordFailedBatch('sale-deletes', e); }
      }

      // ── Version-aware note upserts ──────────────────────────────────
      if (noteUpsertRows.length > 0) {
        var seenNoteIds = Object.create(null);
        for (var ni = noteUpsertRows.length - 1; ni >= 0; ni--) {
          if (seenNoteIds[noteUpsertRows[ni].id]) {
            noteUpsertRows.splice(ni, 1);
            noteUpsertActIds.splice(ni, 1);
          } else {
            seenNoteIds[noteUpsertRows[ni].id] = true;
          }
        }
        try {
          for (var npi = 0; npi < noteUpsertRows.length; npi++) {
            var noteActionId = noteUpsertActIds[npi];
            var noteAction = pending.find(function (candidate) { return candidate.id === noteActionId; });
            if (!noteAction) throw new Error('Missing queued note action');
            noteUpsertRows[npi].request_id = await ensureActionRequestId(noteAction);
          }
          assertCurrentSyncAccount();
          var rn1 = await supabase.rpc('qs_sync_notes_v3', { rows: noteUpsertRows });
          assertCurrentSyncAccount();
          if (rn1.error) throw rn1.error;
          var noteResults = Array.isArray(rn1.data) ? rn1.data : [];
          for (var nri = 0; nri < noteResults.length; nri++) {
            var noteResult = noteResults[nri];
            var groupedIds = noteUpsertActionIdsByNote[String(noteResult.id)] || [];
            if (noteResult.status === 'conflict') {
              var noteServerMs = noteResult.server_updated_at ? Date.parse(noteResult.server_updated_at) : null;
              for (var nci = 0; nci < groupedIds.length; nci++) {
                await window.qsdb.markPendingConflict(groupedIds[nci], {
                  kind: 'note-update', serverUpdatedAt: noteResult.server_updated_at || null
                });
              }
              if (window.__QS_APP) window.__QS_APP.updateNote(noteResult.id, {
                syncConflict: true, serverUpdatedAt: noteServerMs
              });
              try { window.__QS_APP.toast('A note changed on another device. Your local version is preserved for review.', 'warning', 6500); } catch (_) {}
              continue;
            }
            var appliedNoteMs = noteResult.server_updated_at ? Date.parse(noteResult.server_updated_at) : null;
            if (window.__QS_APP) window.__QS_APP.updateNote(noteResult.id, {
              updatedAt: appliedNoteMs, serverUpdatedAt: appliedNoteMs, syncConflict: false
            });
            // A note created/updated and then deleted in the same offline batch
            // must delete the just-written server version, not its local timestamp.
            if (appliedNoteMs) {
              for (var ndv = 0; ndv < noteDeleteActions.length; ndv++) {
                var followupNoteDelete = noteDeleteActions[ndv];
                if (String(followupNoteDelete.item.id) === String(noteResult.id)) {
                  followupNoteDelete.item = Object.assign({}, followupNoteDelete.item, { expectedUpdatedAt: appliedNoteMs });
                  await window.qsdb.setPendingExpectedUpdatedAt(followupNoteDelete.id, appliedNoteMs);
                }
              }
            }
            doneActIds = doneActIds.concat(groupedIds);
          }
          doneActIds = doneActIds.concat(noteSupersededActIds);
        } catch (e) { rethrowAccountChanged(e); console.error('[qsdb] Version-aware note upsert failed:', e); recordFailedBatch('notes', e); }
      }

      // ── Version-aware note deletes ─────────────────────────────────
      for (var ndi = 0; ndi < noteDeleteActions.length; ndi++) {
        var noteDeleteAct = noteDeleteActions[ndi];
        try {
          var noteDeleteRequestId = await ensureActionRequestId(noteDeleteAct);
          var noteDeleteExpectedAt = noteDeleteAct.item.expectedUpdatedAt != null
            ? new Date(Number(noteDeleteAct.item.expectedUpdatedAt)).toISOString() : null;
          assertCurrentSyncAccount();
          var noteDeleteResult = await supabase.rpc('qs_delete_note_v3', {
            p_note_id: String(noteDeleteAct.item.id),
            p_expected_updated_at: noteDeleteExpectedAt,
            p_request_id: noteDeleteRequestId
          });
          assertCurrentSyncAccount();
          if (noteDeleteResult.error) throw noteDeleteResult.error;
          var noteDeleteRow = Array.isArray(noteDeleteResult.data) ? noteDeleteResult.data[0] : noteDeleteResult.data;
          if (!noteDeleteRow || noteDeleteRow.status === 'conflict') {
            await window.qsdb.markPendingConflict(noteDeleteAct.id, {
              kind: 'note-delete', serverUpdatedAt: noteDeleteRow && noteDeleteRow.server_updated_at || null
            });
            try {
              assertCurrentSyncAccount();
              var remoteNoteResult = await supabase.from('notes').select('*')
                .eq('id', String(noteDeleteAct.item.id)).eq('user_id', userId).maybeSingle();
              assertCurrentSyncAccount();
              var remoteNote = remoteNoteResult.data;
              if (remoteNote && window.__QS_APP) window.__QS_APP.restoreNote({
                id: remoteNote.id, title: remoteNote.title, content: remoteNote.content,
                ts: remoteNote.created_at ? Date.parse(remoteNote.created_at) : Date.now(),
                updatedAt: remoteNote.updated_at ? Date.parse(remoteNote.updated_at) : null,
                serverUpdatedAt: remoteNote.updated_at ? Date.parse(remoteNote.updated_at) : null,
                syncConflict: true
              });
            } catch (restoreNoteError) { rethrowAccountChanged(restoreNoteError); warn('Could not restore note after delete conflict:', restoreNoteError); }
            try { window.__QS_APP.toast('This note changed on another device, so the delete was stopped and the latest note was restored.', 'warning', 6500); } catch (_) {}
            continue;
          }
          doneActIds.push(noteDeleteAct.id);
        } catch (noteDeleteError) {
          rethrowAccountChanged(noteDeleteError);
          console.error('[qsdb] Version-aware note delete failed:', noteDeleteError);
          recordFailedBatch('note-delete:' + String(noteDeleteAct.item.id), noteDeleteError);
        }
      }

      // ── Atomic stock/sale intents ────────────────────────────────
      // Quantity mutations are semantic deltas, not absolute values. The
      // database owns the row lock and idempotency key, so two devices can
      // restock/sell the same product without lost updates or double retries.
      for (var si = 0; si < stockSerial.length; si++) {
        var act = stockSerial[si];
        try {
          var productId = String(act.item.productId || '').slice(0, 64);
          var deltaQty = Math.floor(Number(act.item.qty) || 0);
          // Legacy queued stock intents may predate the UUID fix. Upgrade the persisted action once before validation/RPC.
          var requestId = await ensureActionRequestId(act);
          if (!deltaQty || !/^[a-zA-Z0-9_\-]{1,64}$/.test(productId) ||
              !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(requestId)) {
            throw new Error('Invalid stock intent');
          }
          assertCurrentSyncAccount();
          var stockRpc = await supabase.rpc('qs_apply_stock_delta_v3', {
            p_product_id: productId, p_delta: deltaQty, p_request_id: requestId
          });
          assertCurrentSyncAccount();
          if (stockRpc.error) throw stockRpc.error;
          var stockResult = Array.isArray(stockRpc.data) ? stockRpc.data[0] : stockRpc.data;
          if (!stockResult || typeof stockResult.resulting_qty !== 'number') {
            throw new Error('Stock RPC returned no authoritative quantity.');
          }
          if (window.__QS_APP && typeof window.__QS_APP.updateProduct === 'function') {
            window.__QS_APP.updateProduct(productId, {
              qty: Number(stockResult.resulting_qty),
              serverUpdatedAt: stockResult.server_updated_at
                ? Date.parse(stockResult.server_updated_at) : null,
              syncConflict: false
            });
          }
          doneActIds.push(act.id);
        } catch (e) {
          rethrowAccountChanged(e);
          warn('[qsdb] atomic stock intent failed for action ' + act.id + ':', e.message || e);
          recordFailedBatch('stock-adjustments', e);
        }
      }

      for (var sai = 0; sai < saleIntentSerial.length; sai++) {
        var saleAct = saleIntentSerial[sai];
        try {
          var saleRequestId = String(saleAct.item && saleAct.item.requestId || '');
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(saleRequestId)) {
            saleRequestId = createDurableRequestId();
            saleAct.item = Object.assign({}, saleAct.item, { requestId: saleRequestId });
            await window.qsdb.setPendingRequestId(saleAct.id, saleRequestId);
          }
          var saleItem = sanitiseSale(Object.assign({}, saleAct.item, { requestId: saleRequestId }));
          assertCurrentSyncAccount();
          var saleRpc = await supabase.rpc('qs_record_sale_v3', {
            p_sale: {
              id: saleItem.id, product_id: saleItem.productId, qty: saleItem.qty,
              price: saleItem.price, cost: saleItem.cost,
              sale_date: new Date(saleItem.ts).toISOString(),
              product_name: saleItem.productName || null,
              barcode: saleItem.barcode || null,
              category: saleItem.category || null,
              payment_method: saleItem.paymentMethod || null
            },
            p_request_id: saleRequestId
          });
          assertCurrentSyncAccount();
          if (saleRpc.error) throw saleRpc.error;
          var saleResult = Array.isArray(saleRpc.data) ? saleRpc.data[0] : saleRpc.data;
          if (!saleResult || typeof saleResult.resulting_qty !== 'number') {
            throw new Error('Sale RPC returned no authoritative quantity.');
          }
          if (window.__QS_APP && typeof window.__QS_APP.updateProduct === 'function') {
            window.__QS_APP.updateProduct(saleItem.productId, {
              qty: Number(saleResult.resulting_qty),
              serverUpdatedAt: saleResult.server_updated_at
                ? Date.parse(saleResult.server_updated_at) : null,
              syncConflict: false
            });
          }
          doneActIds.push(saleAct.id);
        } catch (e) {
          rethrowAccountChanged(e);
          warn('[qsdb] atomic sale failed for action ' + saleAct.id + ':', e.message || e);
          recordFailedBatch('sales', e);
        }
      }

      for (var sri = 0; sri < saleReverseSerial.length; sri++) {
        var reverseAct = saleReverseSerial[sri];
        try {
          var reverseRequestId = String(reverseAct.item && reverseAct.item.requestId || '');
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(reverseRequestId)) {
            reverseRequestId = createDurableRequestId();
            reverseAct.item = Object.assign({}, reverseAct.item, { requestId: reverseRequestId });
            await window.qsdb.setPendingRequestId(reverseAct.id, reverseRequestId);
          }
          var reverseItem = sanitiseSale(Object.assign({}, reverseAct.item, { requestId: reverseRequestId }));
          assertCurrentSyncAccount();
          var reverseRpc = await supabase.rpc('qs_reverse_sale_v3', {
            p_sale_id: reverseItem.id, p_request_id: reverseRequestId
          });
          assertCurrentSyncAccount();
          if (reverseRpc.error) throw reverseRpc.error;
          var reverseResult = Array.isArray(reverseRpc.data) ? reverseRpc.data[0] : reverseRpc.data;
          if (!reverseResult || typeof reverseResult.resulting_qty !== 'number') {
            throw new Error('Sale reversal RPC returned no authoritative quantity.');
          }
          if (window.__QS_APP && typeof window.__QS_APP.updateProduct === 'function') {
            window.__QS_APP.updateProduct(reverseItem.productId, {
              qty: Number(reverseResult.resulting_qty),
              serverUpdatedAt: reverseResult.server_updated_at
                ? Date.parse(reverseResult.server_updated_at) : null,
              syncConflict: false
            });
          }
          doneActIds.push(reverseAct.id);
        } catch (e) {
          rethrowAccountChanged(e);
          // A second device may already have reversed this sale, or a legacy
          // product-delete queue may target a sale now removed with its product.
          // "Not found" means no sale remains to restore; never retry forever.
          if (String(e && e.message || e).includes('Sale not found')) {
            doneActIds.push(reverseAct.id);
            warn('[qsdb] sale reversal already completed elsewhere for action ' + reverseAct.id);
          } else {
            warn('[qsdb] atomic sale reversal failed for action ' + reverseAct.id + ':', e.message || e);
            if (failedBatches.indexOf('sale-reversals') === -1) recordFailedBatch('sale-reversals', e);
          }
        }
      }

      // ── Mark done ────────────────────────────────────────────────
      assertCurrentSyncAccount();
      for (var di = 0; di < doneActIds.length; di++) {
        assertCurrentSyncAccount();
        try {
          await window.qsdb.clearPending(doneActIds[di]);
          assertCurrentSyncAccount();
        } catch (clearPendingError) {
          rethrowAccountChanged(clearPendingError);
          warn('Could not acknowledge synced queue action ' + doneActIds[di] + ':', clearPendingError);
        }
      }

      var deferred = pending.length - invalidActIds.length - doneActIds.length;
      // Unassigned legacy rows remain quarantined and visible as a warning,
      // never as a failure of current-account mutations. Current-account work
      // must be judged only by its own mutation results.
      log('Sync done. Done:', doneActIds.length, '/ Total:', pending.length, '/ Deferred:', deferred,
          '/ Unassigned legacy:', unassignedPending);

      if (doneActIds.length > 0) document.dispatchEvent(new Event('qs:data:synced'));

    } catch (e) {
      warn('syncPendingToSupabase error:', e);
      fatalError = e;
    }
    // FIXED: isSyncing reset happens here — after the try/catch — so it fires
    // on every code path: normal completion, thrown exception, and the early
    // returns above (which set isSyncing = false then return before this line).
    isSyncing = false;

    return {
      ok: !fatalError && failedBatches.length === 0,
      synced: (typeof doneActIds !== 'undefined' && doneActIds) ? doneActIds.length : 0,
      total: (typeof pending !== 'undefined' && pending) ? pending.length : 0,
      failedBatches: failedBatches,
      unassignedPending: unassignedPending,
      fatalError: fatalError ? (fatalError.message || String(fatalError)) : null,
      retryable: transientFailures.length > 0 || failedBatches.indexOf('offline') !== -1,
      transientFailures: transientFailures.slice()
    };
  }

  qsdb.syncPendingToSupabase = syncPendingToSupabase;
  window.qsdb = Object.freeze(qsdb);

  // ── Sync triggers ────────────────────────────────────────────────────
  window.addEventListener('online', function () {
    log('Network restored — scheduling sync.'); schedulePendingSync();
  });
  document.addEventListener('qs:user:auth', function () { schedulePendingSync(); });
  window.addEventListener('pageshow', function () {
    if (navigator.onLine) schedulePendingSync();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && navigator.onLine) schedulePendingSync();
  });
  // Only attempt on load if a session is already present — avoids wasted
  // round-trip + 3-second delay on unauthenticated / first-ever loads.
  window.addEventListener('load', function () {
    // __QS_SUPABASE.user is always null (frozen object).
    // Check __QS_APP.getUser() instead, with fallback to localStorage
    // session flag for cases where appss.js hasn't initialised yet.
    var hasUser = (window.__QS_APP && typeof window.__QS_APP.getUser === 'function' && window.__QS_APP.getUser())
      || (window.__QS_SUPABASE && window.__QS_SUPABASE.user)
      || localStorage.getItem('qs_session_active') === 'true';
    if (hasUser) {
      setTimeout(schedulePendingSync, 1500);
    }
  });

})();
