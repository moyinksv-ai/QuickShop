/*
 * QuickShop — appss.js
 * ─────────────────────────────────────────────────────────────────────────────
 * All logic lives inside initApp() to share a single closed scope.
 * No globals are created. Sections are clearly marked for navigation.
 *
 * TABLE OF CONTENTS
 * ─────────────────
 *  §0  Bootstrap & Helpers     waitForSupabaseReady, initApp entry, Sentry
 *  §1  Core Utilities          escapeHtml, uid, dates, toast, compressImage
 *  §2  Pull-to-Refresh         initPullToRefresh, triggerRefresh
 *  §3  Modal & UI Helpers      confirm, backdrop, showModal, loading, auth forms
 *  §4  Data Layer              setUserProfile, getUserProfile, saveState,
 *                               validateLoadedState, loadLocalData, syncCloudData
 *  §5  Auth                    initAuthHandlers, initAuth, handleAuthUser,
 *                               handleAuthLogout
 *  §6  Scanner                 startScanner, handleScanResult, handlers
 *  §7  Inventory — Products    renderChips, renderProducts, openModalFor,
 *                               doAddStock, doSell, undoLastFor, removeProduct
 *  §8  Inventory — Forms       imageUpload, clearAddForm, validateProduct,
 *                               initAddProductHandler, CSV import
 *  §9  Activity Log            addActivityLog, renderActivityLog, auditLog
 * §10  Dashboard               renderDashboard
 * §11  Notes                   renderNotes, initNotesHandlers
 * §12  Settings & Demo         initDemoAndSettingsHandlers, renderCategoryEditor,
 *                               renderSettingsPanel
 * §13  Navigation              setActiveView, cleanupViewState, initNavigationHandlers
 * §14  Reports                 createBuckets, renderReports, renderReportsChart,
 *                               renderTop3Products, initReportsHandlers, generateCsv
 * §15  Insights & Copilot      _computeSignals, _buildInsightDom, copilot session,
 *                               merchant memory, Gemini AI, generateAdvancedInsights
 * §16  Search & Theme          initSearchHandler, initThemeToggle, toggleTheme
 * §17  App Bootstrap           initAppUI, boot sequence, back button, visibility
 * §18  Inventory Bridge        window.__QS_APP — public API for inventory.js
 * ─────────────────────────────────────────────────────────────────────────────
 */

function waitForSupabaseReady(timeoutMs = 3000) {
  return new Promise((resolve) => {
    if (window.__QS_SUPABASE && window.__QS_SUPABASE.client) return resolve(window.__QS_SUPABASE);
    let waited = 0;
    const iv = setInterval(() => {
      if (window.__QS_SUPABASE && window.__QS_SUPABASE.client) {
        clearInterval(iv);
        return resolve(window.__QS_SUPABASE);
      }
      waited += 100;
      if (waited >= timeoutMs) {
        clearInterval(iv);
        return resolve(window.__QS_SUPABASE || null);
      }
    }, 100);
  });
}

function mergeSalesWithPendingMutations(localSales, cloudSales, pendingChanges, cutoff) {
  const actions = Array.isArray(pendingChanges) ? pendingChanges : [];
  const pendingSaleDeletes = new Set(actions
    .filter(action => action && action.type === 'removeSale' && action.item && action.item.id != null)
    .map(action => String(action.item.id)));
  const pendingSaleAdds = actions
    .filter(action => action && action.type === 'addSale' && action.item && action.item.id != null)
    .map(action => action.item);
  const merged = new Map();

  // Keep historical local rows, plus any recent sale whose durable add intent
  // is still queued. The queue item is also the recovery source if a concurrent
  // cloud pull already removed that sale from local state.
  (Array.isArray(localSales) ? localSales : []).forEach(sale => {
    if (!sale || sale.id == null) return;
    const id = String(sale.id);
    if (pendingSaleDeletes.has(id)) return;
    if (Number(sale.ts) < cutoff) merged.set(id, sale);
  });
  pendingSaleAdds.forEach(sale => {
    const id = String(sale.id);
    if (!pendingSaleDeletes.has(id)) merged.set(id, Object.assign({}, sale, { id }));
  });

  // A pending undo/delete must win over a stale cloud row until its server
  // reversal is confirmed. Otherwise the next pull resurrects the sale.
  (Array.isArray(cloudSales) ? cloudSales : []).forEach(sale => {
    if (!sale || sale.id == null) return;
    const id = String(sale.id);
    if (!pendingSaleDeletes.has(id)) merged.set(id, sale);
  });
  return Array.from(merged.values());
}

function initApp() {
  'use strict';


  // ═══════════════════════════════════════════════════════════════════════════
  // §0  BOOTSTRAP & HELPERS
  // ═══════════════════════════════════════════════════════════════════════════
  const IS_PROD = window.location.hostname !== 'localhost' && !window.location.hostname.includes('127.0.0.1');
  const log = IS_PROD ? () => {} : (...a) => console.log('[QS]', ...a);

  // ── Referral capture ─────────────────────────────────────────────────────
  // Persist only well-formed referral tokens. A later valid click replaces an
  // earlier pending click; malformed query strings never erase a good token.
  // UUID links remain supported while /r/<16-hex-code> links use the resolver.
  (function captureReferral() {
    try {
      var _refParam = new URLSearchParams(window.location.search).get('ref') || '';
      var _pathMatch = window.location.pathname.match(/^\/r\/([0-9a-f]{16})\/?$/i);
      var _refCandidate = _pathMatch ? _pathMatch[1] : _refParam;
      var _validRef = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(_refCandidate) ||
                     /^[0-9a-f]{16}$/i.test(_refCandidate);
      if (_validRef) {
        localStorage.setItem('qs_pending_referral', _refCandidate);
        try { sessionStorage.setItem('qs_referrer_id', _refCandidate); } catch (_) {}
      }
    } catch (_) {}
  })();

  // ── Sentry initialisation ────────────────────────────────────────────────
  // DSN is public-safe — it only allows data IN, never exposes your data.
  if (typeof Sentry !== 'undefined') {
    Sentry.init({
      dsn: 'https://ff53979943e0f2a3ac927b695658968c@o4511099920449536.ingest.de.sentry.io/4511099927134288',
      release: 'quickshop@4.48',
      environment: IS_PROD ? 'production' : 'development',
      // Capture 100% of errors, 5% of performance traces (free tier safe)
      tracesSampleRate: 0.05,
      // Ignore benign browser noise
      ignoreErrors: [
        'ResizeObserver loop limit exceeded',
        'ResizeObserver loop completed with undelivered notifications',
        'Non-Error promise rejection captured',
        'NetworkError',
        'Load failed',
        'AbortError',
      ],
      beforeSend(event) {
        // Strip any accidental PII from breadcrumbs before sending
        if (event.breadcrumbs && event.breadcrumbs.values) {
          event.breadcrumbs.values = event.breadcrumbs.values.map(b => {
            if (b.data && b.data.url) {
              try {
                const u = new URL(b.data.url);
                u.search = ''; // strip query params (may contain tokens)
                b.data.url = u.toString();
              } catch(_) {}
            }
            return b;
          });
        }
        return event;
      }
    });
  }
  // ── End Sentry init ──────────────────────────────────────────────────────
  const errlog = (...a) => {
    console.error('[QS Error]', ...a);
    // Forward to Sentry if available — captures the Error object (last arg)
    // so Sentry gets the full stack trace, not just a string.
    if (typeof Sentry !== 'undefined') {
      const err = a.find(x => x instanceof Error);
      if (err) {
        Sentry.captureException(err, { extra: { context: a[0] } });
      } else {
        Sentry.captureMessage(a.map(x => String(x)).join(' '), 'error');
      }
    }
  };
  

  // ═══════════════════════════════════════════════════════════════════════════
  // §1  CORE UTILITIES — escapeHtml, uid, dates, formatters, toast, compressImage
  // ═══════════════════════════════════════════════════════════════════════════
  function escapeHtml(s) { return String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;').replace(/'/g,'&#39;'); }
  // FIX 1: Use crypto.randomUUID() to prevent ID collisions — Math.random() is not cryptographically safe.
  function uid() {
    try { return self.crypto.randomUUID().replace(/-/g, '').slice(0, 20); }
    catch (_) { return 'p' + Math.random().toString(36).slice(2, 9) + Date.now().toString(36); }
  }
  // noteUid() returns a full RFC-4122 UUID with dashes — required because
  // the Supabase notes table id column is type UUID, not TEXT.
  // uid() strips dashes and truncates which is valid for TEXT columns (products/sales)
  // but throws "invalid input syntax for type uuid" on UUID columns.
  function noteUid() {
    try { return self.crypto.randomUUID(); }
    catch (_) {
      // Fallback: generate a valid UUID v4 format manually
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        var r = Math.random() * 16 | 0;
        return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
      });
    }
  }
  const _n = function(v) { const num = Number(v || 0); return isNaN(num) ? 0 : num; };
  const _fmt = function(v) { return '₦' + Number(v || 0).toLocaleString('en-NG'); };
  // Expose as read-only globals — external scripts cannot overwrite these
  try {
    Object.defineProperty(window, 'n',   { value: _n,   writable: false, configurable: false, enumerable: false });
    Object.defineProperty(window, 'fmt', { value: _fmt, writable: false, configurable: false, enumerable: false });
  } catch(_) { window.n = _n; window.fmt = _fmt; } // fallback for edge environments
  function startOfDay(ts) { const d = new Date(ts); d.setHours(0,0,0,0); return d.getTime(); }
  function formatShortDate(ts) { return new Date(ts).toLocaleDateString('en-GB', { month:'short', day:'numeric' }); }
  function formatDateTime(ts) { return new Date(ts).toLocaleString('en-GB', { day:'2-digit', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit' }); }
  
  let toastTimer = null;

  // Toast config per type
  // Solid dark backgrounds — readable on both light and dark themes.
  // The toast floats above the page so it must not rely on the page
  // background for contrast. Semi-transparent bgs looked washed out in
  // light mode (screenshot confirmed).
  const TOAST_CFG = {
    success: { icon: '✓', accent: 'var(--brand-text)', bg: 'var(--bg-glass)', border: 'var(--border-glass)', text: 'var(--text-primary)' },
    error:   { icon: '✕', accent: '#ef4444', bg: '#1c0a0a', border: 'rgba(239,68,68,0.4)',   text: '#fca5a5' },
    warning: { icon: '⚠', accent: '#f59e0b', bg: '#1c1007', border: 'rgba(245,158,11,0.4)', text: '#fcd34d' },
    info:    { icon: 'ℹ', accent: 'var(--brand-text)', bg: 'var(--bg-glass)', border: 'var(--border-glass)', text: 'var(--brand-text)' },
  };

  function toast(message, type = 'info', ms = 3200) {
    try {
      const cfg = TOAST_CFG[type] || TOAST_CFG.info;

      // Build or reuse container
      let t = document.getElementById('appToast');
      if (!t) {
        t = document.createElement('div');
        t.id = 'appToast';
        t.setAttribute('role', 'status');
        t.setAttribute('aria-live', 'polite');
        t.setAttribute('aria-atomic', 'true');
        Object.assign(t.style, {
          position: 'fixed',
          left: '12px', right: '12px',
          top: 'calc(env(safe-area-inset-top, 0px) + 12px)',
          maxWidth: '420px', margin: '0 auto',
          borderRadius: '14px',
          boxShadow: '0 8px 32px rgba(0,0,0,0.45), 0 2px 8px rgba(0,0,0,0.3)',
          opacity: '0',
          transform: 'translateY(-24px) scale(0.97)',
          transition: 'opacity 0.28s cubic-bezier(0.34,1.56,0.64,1), transform 0.28s cubic-bezier(0.34,1.56,0.64,1)',
          zIndex: '1000002',
          pointerEvents: 'none', // none when invisible — never blocks taps underneath
          overflow: 'hidden',
          display: 'flex',
          alignItems: 'stretch',
        });
        document.body.appendChild(t);
      }

      if (toastTimer) clearTimeout(toastTimer);

      // Rebuild inner HTML each call for correct type styling
      t.style.background = cfg.bg;
      t.style.border = '1px solid ' + cfg.border;
      t.innerHTML = '';

      // Left accent bar
      const accent = document.createElement('div');
      Object.assign(accent.style, {
        width: '4px', flexShrink: '0',
        background: cfg.accent,
        borderRadius: '14px 0 0 14px',
      });

      // Body
      const body = document.createElement('div');
      Object.assign(body.style, {
        display: 'flex', alignItems: 'center', gap: '10px',
        flex: '1', minWidth: '0', padding: '12px 14px',
      });

      const iconEl = document.createElement('span');
      Object.assign(iconEl.style, {
        fontSize: '15px', fontWeight: '800',
        color: cfg.accent, flexShrink: '0',
        width: '18px', textAlign: 'center',
      });
      iconEl.textContent = cfg.icon;

      const msgEl = document.createElement('span');
      Object.assign(msgEl.style, {
        fontSize: '13px', fontWeight: '600',
        color: cfg.text, lineHeight: '1.45', flex: '1', minWidth: '0',
        overflowWrap: 'anywhere',
      });
      msgEl.textContent = message;

      // Dismiss X
      const dismiss = document.createElement('button');
      Object.assign(dismiss.style, {
        background: 'none', border: 'none',
        color: 'rgba(255,255,255,0.5)', fontSize: '16px',
        cursor: 'pointer', padding: '0', flexShrink: '0',
        lineHeight: '1', marginLeft: '4px',
      });
      dismiss.textContent = '×';
      dismiss.setAttribute('aria-label', 'Dismiss');
      dismiss.addEventListener('click', function () {
        t.style.opacity = '0';
        t.style.transform = 'translateY(-16px) scale(0.96)';
        t.style.pointerEvents = 'none';
        if (toastTimer) { clearTimeout(toastTimer); toastTimer = null; }
      });

      body.appendChild(iconEl);
      body.appendChild(msgEl);
      body.appendChild(dismiss);
      t.appendChild(accent);
      t.appendChild(body);

      // Animate in
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          t.style.opacity = '1';
          t.style.transform = 'translateY(0) scale(1)';
          t.style.pointerEvents = 'auto'; // enable interaction while visible
        });
      });

      toastTimer = setTimeout(() => {
        t.style.opacity = '0';
        t.style.transform = 'translateY(-16px) scale(0.96)';
        t.style.pointerEvents = 'none'; // disable when invisible — stop blocking taps
        toastTimer = null;
      }, ms);

    } catch (e) { console.warn('toast failed', e); }
  }

  function compressImage(file, maxWidth = 1024, quality = 0.7) {
    return new Promise((resolve, reject) => {
      if (!file) return reject(new Error('No image file was selected.'));
      let settled = false;
      let objectUrl = null;

      const cleanup = () => {
        if (objectUrl) {
          try { URL.revokeObjectURL(objectUrl); } catch (_) {}
          objectUrl = null;
        }
      };

      const fail = (message) => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(new Error(message));
      };

      const finishFromSource = (source, closeSource) => {
        if (settled) {
          if (closeSource && source && typeof source.close === 'function') {
            try { source.close(); } catch (_) {}
          }
          return;
        }
        try {
          let width = source.naturalWidth || source.width;
          let height = source.naturalHeight || source.height;
          if (!width || !height) return fail('The selected image has invalid dimensions.');
          if (width > maxWidth) {
            height = Math.round(height * (maxWidth / width));
            width = maxWidth;
          }

          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) return fail('Image preparation is unavailable in this browser.');

          ctx.drawImage(source, 0, 0, width, height);
          if (closeSource && typeof source.close === 'function') {
            try { source.close(); } catch (_) {}
          }
          cleanup();

          canvas.toBlob((blob) => {
            if (settled) return;
            if (blob && blob.size > 0) {
              settled = true;
              resolve(blob);
            } else {
              fail('The image could not be compressed. Please try another image.');
            }
          }, 'image/jpeg', quality);
        } catch (_) {
          fail('The selected image could not be prepared by this browser. Please try again.');
        }
      };

      // A Blob URL can fail for some Android document-provider Files even
      // when the underlying bytes are readable. Keep a second, independent
      // read path: FileReader -> data URL -> Image. This is a decoder fallback,
      // not a retry of the network upload, and it runs before any remote write.
      let dataUrlFallbackStarted = false;
      const loadViaDataUrl = () => {
        if (settled || dataUrlFallbackStarted) return;
        dataUrlFallbackStarted = true;
        cleanup();

        try {
          const reader = new FileReader();
          reader.onerror = () => fail('The selected image could not be read from this device. Please select it again.');
          reader.onload = (event) => {
            if (settled) return;
            const fallbackImg = new Image();
            fallbackImg.onerror = () => fail(
              'The selected file could not be decoded as an image. Please choose a JPG, PNG or WebP image and try again.'
            );
            fallbackImg.onload = () => finishFromSource(fallbackImg, false);
            try {
              const dataUrl = event && event.target && event.target.result;
              if (typeof dataUrl !== 'string' || !/^data:[^,]+,/i.test(dataUrl)) {
                return fail('The selected file did not contain readable image data.');
              }
              fallbackImg.src = dataUrl;
            } catch (_) {
              fail('The selected image could not be opened from this device. Please select it again.');
            }
          };
          const decodeBlob = file.type && file.type.toLowerCase().startsWith('image/')
            ? file : new Blob([file], { type: 'image/jpeg' });
          reader.readAsDataURL(decodeBlob);
        } catch (_) {
          fail('The selected image could not be read from this device. Please select it again.');
        }
      };

      // Prefer the low-copy Blob URL path. If its decoder fails, fall back to
      // FileReader even when URL.createObjectURL exists (the old path did not).
      const loadViaImageElement = () => {
        if (settled) return;
        const img = new Image();
        img.onerror = loadViaDataUrl;
        img.onload = () => finishFromSource(img, false);

        try {
          if (window.URL && typeof URL.createObjectURL === 'function') {
            objectUrl = URL.createObjectURL(file);
            img.src = objectUrl;
            return;
          }
          loadViaDataUrl();
        } catch (_) {
          loadViaDataUrl();
        }
      };

      // Some Android/iOS file providers expose a perfectly valid Blob/File
      // that the HTMLImageElement path fails to decode. createImageBitmap()
      // gives the browser's image decoder the Blob directly. If it cannot
      // decode this format, keep the established Image/FileReader fallback.
      if (typeof createImageBitmap === 'function') {
        createImageBitmap(file).then((bitmap) => {
          finishFromSource(bitmap, true);
        }).catch(() => {
          loadViaImageElement();
        });
      } else {
        loadViaImageElement();
      }
    });
  }

  const getSupabase = () => window.__QS_SUPABASE || {};
  const getClient = () => (getSupabase().client || null);
  // __QS_SUPABASE.user is always null because supabase-config.js freezes
  // the object before appss.js can write to it. currentUser is the
  // authoritative source — set by handleAuthUser on every auth event.
  const getUser = () => currentUser;

  const LOCAL_KEY_PREFIX = 'quickshop_stable_v1_';
  let currentUser = null;
  let state = { products: [], sales: [], changes: [], notes: [], categories: [], logs: [] };
  let isSyncing = false;
  let isSyncInProgress = false;
  let syncCloudInFlightPromise = null;
  let syncCloudInFlightUserId = null;
  let _lastSyncAt = 0; // timestamp of the last completed syncCloudData call
  let isSaveStateSyncing = false;
  let _lsPersistTimer = null;
  let editingNoteId = null;
  let editingNoteExpectedUpdatedAt = null;
  let editingProductId = null;
  let _pendingResetEmail = '';
  const DEFAULT_CATEGORIES = ['Drinks', 'Snacks', 'Groceries', 'Clothing', 'Others'];
  let activeCategory = 'All';

  let codeReader = null, videoStream = null, lastScannedBarcode = null;
  let scannerActive = false, currentScanMode = 'form', smartScanProduct = null;
  let modalContext = null;

  const $ = id => document.getElementById(id);

  let pullToRefresh = {
    element: null, spinner: null, startY: 0, currentY: 0,
    isPulling: false, isRefreshing: false, threshold: 80, resistance: 0.5,
    state: 'IDLE'
  };


  // ═══════════════════════════════════════════════════════════════════════════
  // §2  PULL-TO-REFRESH
  // ═══════════════════════════════════════════════════════════════════════════
  function initPullToRefresh() {
    const ptr = document.createElement('div');
    ptr.id = 'pullToRefreshIndicator';
    ptr.style.cssText = `position:fixed;top:0;left:0;right:0;height:60px;display:flex;align-items:center;justify-content:center;background:var(--bg-glass);transform:translateY(-60px);transition:transform 0.3s cubic-bezier(0.4,0,0.2,1);z-index:9999;pointer-events:none;`;
    const spinner = document.createElement('div');
    spinner.className = 'spinner';
    spinner.style.cssText = `width:30px;height:30px;border:3px solid var(--border-glass);border-top-color:var(--brand-text);border-radius:50%;`;
    ptr.appendChild(spinner);
    document.body.appendChild(ptr);
    pullToRefresh.element = ptr;
    pullToRefresh.spinner = spinner;
  }

  function updatePullToRefreshUI() {
  if (!pullToRefresh.element) return;
  
  if (pullToRefresh.state === 'PULLING') {
    const distance = Math.min(pullToRefresh.distance, 100);
    pullToRefresh.element.style.transform = `translateY(${distance - 60}px)`;
    if (pullToRefresh.spinner) {
      pullToRefresh.spinner.style.animation = distance > 70 ? 'spin 0.8s linear infinite' : 'none';
    }
  } else if (pullToRefresh.state === 'REFRESHING') {
    pullToRefresh.element.style.transform = 'translateY(0)';
    if (pullToRefresh.spinner) {
      pullToRefresh.spinner.style.animation = 'spin 0.8s linear infinite';
    }
  } else {
    pullToRefresh.element.style.transform = 'translateY(-60px)';
    if (pullToRefresh.spinner) {
      pullToRefresh.spinner.style.animation = 'none';
    }
  }
}

function handleTouchStart(e) {
  // Stop if modal is open or we aren't at the top
  if (document.body.classList.contains('modal-open') || window.scrollY > 5) return;
  
  pullToRefresh.startY = e.touches[0].clientY;
  pullToRefresh.state = 'PULLING';
  pullToRefresh.distance = 0; // Reset
}

function handleTouchMove(e) {
  if (pullToRefresh.state !== 'PULLING') return;

  const currentY = e.touches[0].clientY;
  const delta = currentY - pullToRefresh.startY;

  if (delta < 0 || window.scrollY > 5) {
    pullToRefresh.state = 'IDLE';
    updatePullToRefreshUI();
    return;
  }

  // Apply resistance so the indicator moves at 40% of finger speed —
  // requires a deliberate hard pull rather than an accidental swipe.
  pullToRefresh.distance = delta * 0.4;
  updatePullToRefreshUI();

  if (delta > 10 && e.cancelable) e.preventDefault();
}

function handleTouchEnd() {
  if (pullToRefresh.state === 'PULLING') {
    // Threshold 120px of resisted distance (~300px of actual finger travel)
    // — accidental scrolls never reach this; intentional pulls do.
    if (pullToRefresh.distance > 120) {
      pullToRefresh.state = 'REFRESHING';
      updatePullToRefreshUI();
      setTimeout(() => location.reload(), 500);
    } else {
      pullToRefresh.state = 'IDLE';
      pullToRefresh.distance = 0;
      updatePullToRefreshUI();
    }
  }
}


  async function triggerRefresh() {
    if (isSyncInProgress) return;
    pullToRefresh.isRefreshing = true;
    pullToRefresh.state = 'REFRESHING';
    if (pullToRefresh.element) {
      pullToRefresh.element.style.transition = 'transform 0.3s cubic-bezier(0.4,0,0.2,1)';
      pullToRefresh.element.style.transform = 'translateY(0)';
    }
    if (pullToRefresh.spinner) {
      pullToRefresh.spinner.style.animation = 'spin 0.8s linear infinite';
    }
    if (currentUser && navigator.onLine) {
      const refreshResult = await syncCloudData(currentUser, { force: true });
      setTimeout(() => { 
        resetPullToRefresh(); 
        // Only claim "Refreshed" if it actually succeeded — syncCloudData
        // already shows its own "Failed to sync cloud data" toast otherwise.
        if (!refreshResult || refreshResult.ok !== false) toast('Refreshed', 'info', 1500);
      }, 300);
    } else {
      const currentView = document.querySelector('.panel.active')?.id;
      if (currentView === 'homePanel') { renderProducts(); renderDashboard(); }
      else if (currentView === 'inventoryPanel') renderInventory();
      setTimeout(() => { 
        resetPullToRefresh(); 
        toast('Refreshed', 'info', 1500); 
      }, 300);
    }
  }

  function resetPullToRefresh() {
    if (pullToRefresh.spinner) {
      pullToRefresh.spinner.style.animation = 'none';
    }
    if (pullToRefresh.element) {
      pullToRefresh.element.style.transition = 'transform 0.3s cubic-bezier(0.4,0,0.2,1)';
      pullToRefresh.element.style.transform = 'translateY(-60px)';
    }
    setTimeout(() => {
      pullToRefresh.isRefreshing = false;
      pullToRefresh.state = 'IDLE';
    }, 300);
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §3  MODAL & UI HELPERS — backdrop, confirm, loading, auth forms, inventory insight
  // ═══════════════════════════════════════════════════════════════════════════
  function createModalBackdrop(id, zIndex = 99998) {
    let backdrop = document.getElementById(id);
    if (backdrop) return backdrop;
    backdrop = document.createElement('div');
    backdrop.id = id;
    backdrop.style.cssText = `position:fixed;inset:0;background:rgba(0,0,0,0.75);backdrop-filter:blur(8px);z-index:${zIndex};display:none;align-items:center;justify-content:center;animation:fadeIn 0.2s ease;`;
    document.body.appendChild(backdrop);
    return backdrop;
  }

  function createModalCloseButton(onClose) {
    const btn = document.createElement('button');
    btn.className = 'modal-close-x';
    btn.innerHTML = '&times;';
    btn.type = 'button';
    btn.style.cssText = `position:absolute;top:12px;right:12px;background:transparent;border:0;font-size:32px;line-height:1;color:var(--text-muted);cursor:pointer;padding:4px 8px;transition:color 0.2s,transform 0.2s;z-index:10;`;
    btn.onmouseover = () => { btn.style.color = 'var(--text-dark)'; btn.style.transform = 'scale(1.1)'; };
    btn.onmouseout = () => { btn.style.color = 'var(--text-muted)'; btn.style.transform = 'scale(1)'; };
    btn.onclick = onClose;
    return btn;
  }

  function showAddForm(asModal = true) {
    if (window.__QS_INVENTORY) window.__QS_INVENTORY.showAddForm();
  }

  function hideAddForm() {
    if (window.__QS_INVENTORY) window.__QS_INVENTORY.hideAddForm();
  }

  // FIX 9: applyBottomPadding() removed. CSS .list rule now uses
  // calc(var(--nav-h) + 16px + env(safe-area-inset-bottom)) so inline override is redundant
  // and was adding a competing 40px on top of what CSS already set.

  function setupActivityLogClick() {
    const activityLogList = $('activityLogList');
    if (!activityLogList) return;
    const newList = activityLogList.cloneNode(true);
    activityLogList.parentNode.replaceChild(newList, activityLogList);
    newList.addEventListener('click', (e) => {
      const row = e.target.closest('#activityLogList > div');
      if (row) openFullAuditLog();
    });
    newList.addEventListener('mouseover', (e) => {
      const row = e.target.closest('#activityLogList > div');
      if (row) { row.style.background = 'var(--card-glass-hover)'; row.style.cursor = 'pointer'; }
    });
    newList.addEventListener('mouseout', (e) => {
      const row = e.target.closest('#activityLogList > div');
      if (row) row.style.background = 'var(--card-glass)';
    });
  }

  function showModal() {
    const mb = $('modalBackdrop');
    if (!mb) return;
    mb.style.display = 'flex';
    
    let existingCloseBtn = mb.querySelector('.modal-close-x');
    if (!existingCloseBtn) {
      const modalEl = mb.querySelector('.modal');
      if (modalEl) {
        const closeBtn = createModalCloseButton(hideModal);
        modalEl.insertBefore(closeBtn, modalEl.firstChild);
      }
    }
    
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const qty = $('modalQty');
        if (qty) { qty.focus(); qty.select(); }
      });
    });
  }

  function hideModal() {
    const mb = $('modalBackdrop');
    modalContext = null;
    const errEl = $('modalError');
    if (errEl) errEl.textContent = '';
    if (!mb || mb.style.display === 'none') return;
    // Animate out — .closing triggers CSS scaleOut on .modal + fadeOut on .modal-backdrop.
    // 200ms timeout outlasts both animations before snapping to display:none.
    const modalEl = mb.querySelector('.modal');
    mb.classList.add('closing');
    if (modalEl) modalEl.classList.add('closing');
    setTimeout(() => {
      mb.style.display = 'none';
      mb.classList.remove('closing');
      if (modalEl) modalEl.classList.remove('closing');
    }, 200);
  }

  function initKeyboardDetection() {
    document.addEventListener('focusin', (e) => {
      if (['','TEXTAREA','SELECT'].includes(e.target.tagName)) document.body.classList.add('keyboard-open');
    });
    document.addEventListener('focusout', () => {
      setTimeout(() => {
        const active = document.activeElement;
        if (!active || !['','TEXTAREA','SELECT'].includes(active.tagName)) document.body.classList.remove('keyboard-open');
      }, 50);
    });
  }

  function initKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      const isMac = navigator.platform.toUpperCase().indexOf('MAC') >= 0;
      const modKey = isMac ? e.metaKey : e.ctrlKey;
      if (e.key === 'Escape') { hideModal(); hideAddForm(); stopScanner(); closeFullAuditLog(); closeInventoryInsight(); return; }
      if (['','TEXTAREA','SELECT'].includes(e.target.tagName)) return;
      if (modKey && e.key === 'k') { e.preventDefault(); const h = $('headerSearchInput'); if (h) h.focus(); }
      if (modKey && e.key === 'n') {
        e.preventDefault();
        const v = document.querySelector('.panel.active')?.id;
        if (v === 'inventoryPanel') { editingProductId = null; clearAddForm(); showAddForm(true); }
      }
    });
  }

  let confirmResolve = null;
  function initConfirmModal() {
    const backdrop = $('confirmModalBackdrop'), okBtn = $('confirmModalOK'), cancelBtn = $('confirmModalCancel');
    if (!backdrop || !okBtn || !cancelBtn) return;

    // FIX 13: ARIA accessibility attributes
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    const titleEl = $('confirmModalTitle'), msgEl = $('confirmModalMessage');
    if (titleEl && !titleEl.id) titleEl.id = 'confirmModalTitle';
    if (msgEl && !msgEl.id) msgEl.id = 'confirmModalMessage';
    if (titleEl) backdrop.setAttribute('aria-labelledby', 'confirmModalTitle');
    if (msgEl) backdrop.setAttribute('aria-describedby', 'confirmModalMessage');

    const close = (result) => {
      if (confirmResolve) { confirmResolve(result); confirmResolve = null; }
      // Resolve promise immediately so callers aren't blocked by animation timing.
      // Animate the modal out before snapping display:none.
      const modalEl = backdrop.querySelector('.modal');
      backdrop.classList.add('closing');
      if (modalEl) modalEl.classList.add('closing');
      setTimeout(() => {
        backdrop.style.display = 'none';
        backdrop.classList.remove('closing');
        if (modalEl) modalEl.classList.remove('closing');
      }, 200);
    };
    okBtn.addEventListener('click', () => close(true));
    cancelBtn.addEventListener('click', () => close(false));
    backdrop.addEventListener('click', (e) => { if (e.target.id === 'confirmModalBackdrop') close(false); });

    // FIX 13: ESC key closes modal
    backdrop.addEventListener('keydown', (e) => { if (e.key === 'Escape') close(false); });
  }

  // FIX 2: Remove window.confirm() blocking-dialog fallback — resolve(false) gracefully instead.
  function showConfirm({ title = 'Are you sure?', message, okText = 'OK', okDanger = false }) {
    return new Promise((resolve) => {
      const backdrop = $('confirmModalBackdrop'), titleEl = $('confirmModalTitle');
      const messageEl = $('confirmModalMessage'), okBtn = $('confirmModalOK');
      if (!backdrop || !titleEl || !messageEl || !okBtn) return resolve(false);
      confirmResolve = resolve;
      titleEl.textContent = title;
      messageEl.textContent = message;
      okBtn.textContent = okText;
      okBtn.style.background = okDanger ? 'var(--danger)' : 'var(--brand)';
      backdrop.style.display = 'flex';
      // Focus cancel by default — safer UX for destructive actions
      requestAnimationFrame(() => { const c = $('confirmModalCancel'); if (c) c.focus(); });
    });
  }

  function setBottomNavVisible(v) { const bn = document.querySelector('.bottom-nav'); if (bn) bn.style.display = v ? 'flex' : 'none'; }
  function hideAllAuthForms() {
    ['loginForm','signupForm','resetForm','resetVerifyForm','verificationNotice','authLoading'].forEach(id => { const el = $(id); if (el) el.style.display = 'none'; });
  }
  function showLoginForm() { hideAllAuthForms(); const el = $('loginForm'); if (el) el.style.display = 'flex'; clearAuths(); }
  function showSignupForm() { hideAllAuthForms(); const el = $('signupForm'); if (el) el.style.display = 'flex'; clearAuths(); }
  function showResetForm() { hideAllAuthForms(); const el = $('resetForm'); if (el) el.style.display = 'flex'; clearAuths(); }
  function showResetVerifyForm(email) {
    // Keep the auth surface visible after cold reloads, including standalone PWAs.
    document.body.classList.add('qs-auth-pending', 'qs-show-auth');
    const loginScreen = $('loginScreen');
    if (loginScreen) loginScreen.style.display = 'flex';
    setBottomNavVisible(false);
    hideAllAuthForms();
    _pendingResetEmail = email || '';
    try {
      if (_pendingResetEmail) localStorage.setItem('qs_pending_reset_email', _pendingResetEmail);
    } catch (_) {}
    const el = $('resetVerifyForm');
    if (el) el.style.display = 'flex';
  }
  function showVerificationNotice(email) {
    // The CSS intentionally hides #loginScreen unless qs-show-auth is present.
    // Restore both classes so the landing page stays hidden and the OTP panel is visible.
    document.body.classList.add('qs-auth-pending', 'qs-show-auth');
    const loginScreen = $('loginScreen');
    if (loginScreen) loginScreen.style.display = 'flex';
    setBottomNavVisible(false);
    hideAllAuthForms();
    const _verificationEmail = (email || (getUser() && getUser().email) || '').trim();
    if (_verificationEmail) {
      try { localStorage.setItem('qs_pending_verification_email', _verificationEmail); } catch (_) {}
    }
    const el = $('verificationNotice');
    if (el) el.style.display = 'flex';
    const emailEl = $('verificationEmail');
    if (emailEl) emailEl.textContent = _verificationEmail;
  }
  function showAuthLoading() { hideAllAuthForms(); const el = $('authLoading'); if (el) el.style.display = 'flex'; }
  function clearAuths() {
    ['loginEmail','loginPass','signupName','signupBusiness','signupEmail','signupPass','signupPassConfirm','resetEmail','verificationCode','resetCode','resetNewPass','resetNewPassConfirm'].forEach(id => {
      const el = $(id);
      if (el) { el.value = ''; el.classList.remove('error'); }
    });
  }

  function showLoading(show = true, text = 'Processing...') {
    let overlay = $('loadingOverlay');
    if (!overlay && show) {
      overlay = document.createElement('div');
      overlay.id = 'loadingOverlay';
      overlay.className = 'loading-overlay active';
      overlay.innerHTML = '<div class="loading-spinner"><div class="spinner"></div><p>' + escapeHtml(text) + '</p></div>';
      document.body.appendChild(overlay);
      return;
    }
    if (overlay) overlay.classList.toggle('active', !!show);
  }

  function disableBtn(btn, disable = true) {
    if (!btn) return;
    btn.disabled = disable;
    if (disable) btn.setAttribute('aria-busy','true');
    else btn.removeAttribute('aria-busy');
  }

  function validateEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email); }

  function showInventoryInsight(node) {
  const view = $('inventoryInsightView');
  const content = $('inventoryInsightsContent');
  if (!view || !content) return;

  // Replace content safely via DOM
  while (content.firstChild) content.removeChild(content.firstChild);
  if (node instanceof Node) {
    content.appendChild(node);
  } else {
    const fallback = document.createElement('div');
    fallback.style.cssText = 'padding:24px;text-align:center;color:var(--text-muted);font-size:13px;';
    fallback.textContent = 'Insights could not be displayed.';
    content.appendChild(fallback);
  }

  // Show as full-screen (same pattern as audit log)
  view.style.display = 'flex';
  view.classList.remove('closing');

  // Lock background scroll
  document.body.classList.add('modal-open');
  const scrollY = window.scrollY;
  document.body.style.position = 'fixed';
  document.body.style.top = `-${scrollY}px`;
  document.body.style.width = '100%';
  view.dataset.scrollY = scrollY;
}

  function closeInventoryInsight() {
    const view = $('inventoryInsightView');
    if (!view || view.style.display === 'none') return;
    view.classList.add('closing');
    setTimeout(() => {
      view.style.display = 'none';
      view.classList.remove('closing');
      document.body.classList.remove('modal-open');
      const scrollY = view.dataset.scrollY;
      document.body.style.position = '';
      document.body.style.top      = '';
      document.body.style.width    = '';
      if (scrollY) window.scrollTo(0, parseInt(scrollY));
    }, 230);
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §4  DATA LAYER — profile, saveState, validateState, loadLocalData, syncCloudData
  // ═══════════════════════════════════════════════════════════════════════════
  async function setUserProfile(uid, profile) {
    const supabase = getClient();
    if (!supabase) return false;
    try {
      // Routed through upsert_my_profile RPC -- the upsert writes
      // id/email/created_at, which authenticated deliberately lacks
      // INSERT/UPDATE on (profiles_authenticated_read is USING(true), so
      // any column grant there is visible to every other logged-in user).
      // SECURITY DEFINER bypasses that; id is always auth.uid() inside the
      // function, so this can never target another user's row even though
      // the `uid` argument here is no longer sent to the database.
      const profilePayload = {
        name: profile.name,
        business_name: profile.businessName,
        email: profile.email
      };
      if (profile.createdAt) profilePayload.created_at = new Date(profile.createdAt).toISOString();
      if (profile.avatarUrl !== undefined) profilePayload.avatar_url = profile.avatarUrl;
      const { error } = await supabase.rpc('upsert_my_profile', { p: profilePayload });
      if (error) throw error;
      return true;
    } catch (e) { errlog('setUserProfile', e); return false; }
  }

  async function getUserProfile(uid) {
    const supabase = getClient();
    if (!supabase) return null;
    try {
      const { data, error } = await supabase.rpc('get_my_profile').single();
      if (error) throw error;
      return data;
    } catch (e) { errlog('getUserProfile', e); return null; }
  }

  // Existing-vendor cohort is anchored to Supabase Auth's immutable account
  // creation timestamp. profiles.created_at is not suitable: older clients
  // historically rewrote it during account edits.
  const QS_STORE_UPGRADE_CUTOFF = Date.parse('2026-12-11T16:33:33Z');

  function isExistingActiveVendorForStoreUpgrade(user, profile, now) {
    if (!user || !profile) return false;
    const createdAt = Date.parse(user.created_at || '');
    if (!Number.isFinite(createdAt) || createdAt >= QS_STORE_UPGRADE_CUTOFF) return false;
    if (profile.is_active !== true) return false;
    if (profile.is_founder !== true && profile.subscription_expires) {
      const expiresAt = Date.parse(profile.subscription_expires);
      if (!Number.isFinite(expiresAt) || expiresAt < (now || Date.now())) return false;
    }
    return true;
  }

  function shouldShowExistingVendorStoreUpgrade(user, profile, now) {
    return isExistingActiveVendorForStoreUpgrade(user, profile, now) &&
      !profile.public_slug &&
      !(user.user_metadata && user.user_metadata.qs_store_upgrade_dismissed_at);
  }

  function shouldCheckExistingVendorStoreUpgradeProfile(user) {
    if (!user) return false;
    const createdAt = Date.parse(user.created_at || '');
    return Number.isFinite(createdAt) &&
      createdAt < QS_STORE_UPGRADE_CUTOFF &&
      !(user.user_metadata && user.user_metadata.qs_store_upgrade_dismissed_at);
  }

  // One profile lookup per authenticated user per page lifetime. This is a
  // scoped profile read only; it does not trigger a catalogue/storefront pull.
  let _storeUpgradeNoticeCheckedUserId = null;

  function setStoreUpgradeSettingsAttention(visible) {
    const nav = $('navSettings');
    if (!nav) return;
    const label = nav.querySelector('div');
    if (!label) return;

    let badge = label.querySelector('.qs-store-upgrade-nav-badge');
    if (visible) {
      if (!badge) {
        badge = document.createElement('span');
        badge.className = 'qs-store-upgrade-nav-badge';
        badge.textContent = '!';
        badge.setAttribute('aria-label', 'Store link needs your attention');
        badge.style.cssText = 'display:inline-flex;align-items:center;justify-content:center;width:15px;height:15px;margin-left:5px;border-radius:50%;background:#d97706;color:#fff;font-size:10px;font-weight:900;line-height:1;vertical-align:middle;';
        label.appendChild(badge);
      }
      nav.setAttribute('aria-label', 'Settings — store link needs your attention');
    } else {
      if (badge) badge.remove();
      nav.setAttribute('aria-label', 'Settings');
    }

    if (!nav.__qsStoreUpgradeAttentionBound) {
      nav.addEventListener('click', function () {
        setStoreUpgradeSettingsAttention(false);
        const notice = document.getElementById('qs-store-upgrade-login-notice');
        if (notice) notice.remove();
      });
      nav.__qsStoreUpgradeAttentionBound = true;
    }
  }

  function showExistingVendorStoreUpgradeLoginNotice(user, profile) {
    if (!shouldShowExistingVendorStoreUpgrade(user, profile, Date.now())) return;

    const settingsPanel = $('settingsPanel');
    const settingsAlreadyOpen = settingsPanel && settingsPanel.classList.contains('active');
    setStoreUpgradeSettingsAttention(!settingsAlreadyOpen);
    if (settingsAlreadyOpen || document.getElementById('qs-store-upgrade-login-notice')) return;

    const notice = document.createElement('aside');
    notice.id = 'qs-store-upgrade-login-notice';
    notice.setAttribute('role', 'region');
    notice.setAttribute('aria-label', 'Store link invitation');
    notice.setAttribute('aria-live', 'polite');
    notice.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top,0px) + 12px);left:12px;right:12px;z-index:1200;width:auto;max-width:520px;margin:0 auto;padding:16px;border:1px solid var(--border-glass);border-radius:18px;background:var(--card-glass, var(--bg-glass));box-shadow:0 12px 36px rgba(0,0,0,.22);backdrop-filter:blur(16px);-webkit-backdrop-filter:blur(16px);';

    const brand = document.createElement('div');
    brand.textContent = 'YOUR ONLINE STORE';
    brand.style.cssText = 'font-size:10px;font-weight:850;letter-spacing:.9px;color:var(--brand-text);margin-bottom:6px;';
    const title = document.createElement('div');
    title.textContent = 'Give your store a cleaner link.';
    title.style.cssText = 'font-size:17px;line-height:1.3;font-weight:850;color:var(--text-primary);margin-bottom:6px;';
    const copy = document.createElement('div');
    copy.textContent = 'Your store can now have a memorable link based on your business name. Review your business name and WhatsApp contact to get started. No extra payment is needed, and your existing customer links will keep working.';
    copy.style.cssText = 'font-size:12.5px;line-height:1.55;color:var(--text-secondary);margin-bottom:12px;';
    const actions = document.createElement('div');
    actions.style.cssText = 'display:flex;gap:8px;align-items:center;flex-wrap:wrap;';
    const review = document.createElement('button');
    review.type = 'button';
    review.className = 'qs-save-btn';
    review.textContent = 'Review store details';
    review.addEventListener('click', function () {
      notice.remove();
      const nav = $('navSettings');
      if (nav) nav.click();
    });
    const dismiss = document.createElement('button');
    dismiss.type = 'button';
    dismiss.className = 'qs-ghost-btn';
    dismiss.textContent = 'Not now';
    dismiss.addEventListener('click', async function () {
      const sb = getClient();
      const activeUser = getUser() || currentUser || user;
      if (!sb || !activeUser) {
        toast('Please reconnect and try again.', 'error');
        return;
      }
      dismiss.disabled = true;
      try {
        const metadata = Object.assign({}, activeUser.user_metadata || {}, {
          qs_store_upgrade_dismissed_at: new Date().toISOString()
        });
        const result = await sb.auth.updateUser({ data: metadata });
        if (result.error) throw result.error;
        if (!result.data || !result.data.user) throw new Error('QuickShop could not confirm your choice was saved.');
        currentUser = result.data.user;
        setSupabaseUser(currentUser);
        try {
          localStorage.setItem('qs_user_cache', JSON.stringify({
            id: currentUser.id,
            email: currentUser.email || '',
            user_metadata: currentUser.user_metadata || {}
          }));
        } catch (_) {}
        setStoreUpgradeSettingsAttention(false);
        notice.remove();
        toast('No problem. You can find your store link option in Settings.');
      } catch (error) {
        errlog('store upgrade login notice dismissal', error);
        toast('Could not save your choice. Please try again.', 'error');
        dismiss.disabled = false;
      }
    });
    actions.appendChild(review);
    actions.appendChild(dismiss);
    notice.appendChild(brand);
    notice.appendChild(title);
    notice.appendChild(copy);
    notice.appendChild(actions);
    document.body.appendChild(notice);
  }

  function normalizeQuickShopWhatsAppPhone(value) {
    const digits = String(value || '').replace(/\D/g, '');
    if (!digits) return { digits: '', valid: false, reason: 'empty' };
    if (digits.charAt(0) === '0' || digits.indexOf('2340') === 0) return { digits: digits, valid: false, reason: 'country-code' };
    if (!/^[1-9]\d{6,14}$/.test(digits)) return { digits: digits, valid: false, reason: 'length' };
    return { digits: digits, valid: true, reason: '' };
  }

  function resolveQuickShopPhoneSaveState(inputValue, initialValue, profileValue) {
    const input = String(inputValue || '').trim();
    const initial = String(initialValue || '').trim();
    const candidate = input || initial;
    const parsed = normalizeQuickShopWhatsAppPhone(candidate);
    const candidateDigits = String(candidate || '').replace(/\D/g, '');
    const initialDigits = String(initial || '').replace(/\D/g, '');
    const profileDigits = String(profileValue || '').replace(/\D/g, '');
    return {
      digits: parsed.valid ? parsed.digits : '',
      valid: parsed.valid,
      reason: parsed.reason,
      unchanged: !!initialDigits && candidateDigits === initialDigits,
      shouldSave: parsed.valid && (!profileDigits || parsed.digits !== profileDigits)
    };
  }

  // Email confirmation is enabled: signUp deliberately has no authenticated
  // session, so profile writes must wait until a verified auth event. Recover
  // the signup metadata after verification (including on another device),
  // without replacing profile fields that the vendor has already customized.
  function buildSignupProfilePatch(user, existingProfile) {
    const metadata = user && user.user_metadata || {};
    const existing = existingProfile || null;
    const patch = {};
    const signupName = typeof metadata.full_name === 'string' ? metadata.full_name.trim() : '';
    const signupBusiness = typeof metadata.business_name === 'string' ? metadata.business_name.trim() : '';
    const existingName = existing && typeof existing.name === 'string' ? existing.name.trim() : '';
    const existingBusiness = existing && typeof existing.business_name === 'string' ? existing.business_name.trim() : '';

    if (!existingName && signupName) patch.name = signupName;
    if (signupBusiness && (!existingBusiness || existingBusiness === 'My Store')) {
      patch.businessName = signupBusiness;
    }
    if ((!existing || !existing.email) && user && user.email) patch.email = user.email;
    if ((!existing || !existing.created_at) && user && user.created_at) patch.createdAt = user.created_at;
    return patch;
  }

  async function hydrateSignupProfileFromAuthUser(user) {
    if (!user || !user.id) return true;
    const existingProfile = await getUserProfile(user.id);
    const patch = buildSignupProfilePatch(user, existingProfile);
    if (!Object.keys(patch).length) return true;
    return setUserProfile(user.id, patch);
  }

  // ── Local persistence helpers ─────────────────────────────────────────────
  // Problem: JSON.stringify(state) on every sell/restock blocks the main thread
  // because the full state object (products + sales + logs) can be 100–200 KB+
  // on a busy store. On low-end Android this causes visible frame drops during
  // the sell animation.
  //
  // Fix: hot-path mutations call _scheduleLocalPersist() which debounces the
  // write 80 ms. Rapid back-to-back sells (POS mode) coalesce into one write.
  // On page hide / pagehide we flush immediately so data is never lost on
  // sudden app switch or system kill.
  //
  // _flushLocalState() is the single source of truth for the actual write —
  // saveState() calls it directly so it can cancel any pending debounce and
  // write now (the caller already yielded to the event loop via async/await).

  function _getLocalKey() {
    return currentUser ? LOCAL_KEY_PREFIX + currentUser.id : LOCAL_KEY_PREFIX + 'anon';
  }

  function _flushLocalState() {
    if (_lsPersistTimer) { clearTimeout(_lsPersistTimer); _lsPersistTimer = null; }
    try {
      localStorage.setItem(_getLocalKey(), JSON.stringify({...state, lastSync: Date.now()}));
    } catch (e) { errlog('local flush failed', e); toast('Failed to save data locally!', 'error'); }
  }

  function _scheduleLocalPersist() {
    if (_lsPersistTimer) clearTimeout(_lsPersistTimer);
    _lsPersistTimer = setTimeout(_flushLocalState, 80);
  }

  async function saveState() {
    _flushLocalState(); // cancels any pending debounce, writes now
    if (!currentUser || !getClient() || !navigator.onLine) return;
    if (isSaveStateSyncing) return;
    isSaveStateSyncing = true;
    try {
      const supabase = getClient();
      // Notes sync only through the version-aware IndexedDB queue. A direct
      // saveState upsert would bypass compare-and-set and overwrite a newer edit.
      const existingCategories = await supabase.from('categories').select('name').eq('user_id', currentUser.id);
      const existingNames = new Set((existingCategories.data || []).map(c => c.name));
      // FIXED: was a sequential await-in-loop — 1 HTTP call per new category.
      // Now collects new ones and inserts in a single batch call.
      const newCats = state.categories.filter(cat => !existingNames.has(cat));
      if (newCats.length > 0) {
        await supabase.from('categories').insert(newCats.map(name => ({ user_id: currentUser.id, name })));
      }
      if (state.logs.length > 0) {
        const logRows = state.logs.slice(0, 50).map(log => ({
          id: log.id, user_id: currentUser.id,
          action: log.action, details: log.details,
          performed_by: log.user,
          created_at: log.ts ? new Date(log.ts).toISOString() : new Date().toISOString()
        }));
        await supabase.from('audit_logs').upsert(logRows, { onConflict: 'id', ignoreDuplicates: true });
      }
    } catch (e) { errlog('saveState failed', e); toast('Cloud sync failed.', 'error'); }
    finally { isSaveStateSyncing = false; }
  }

  // ── LOCAL STATE SCHEMA VALIDATOR ────────────────────────────────────────────
  // Validates and sanitises every field loaded from localStorage so that a
  // tampered device or browser extension cannot inject malicious content.
  function validateLoadedState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const MAX_ID = 64, MAX_NAME = 200, MAX_CAT = 50, MAX_STR = 500;
    function safeId(v)       { return (typeof v === 'string' && /^[a-zA-Z0-9_\-]{1,64}$/.test(v)) ? v : null; }
    function safeStr(v, max) { return typeof v === 'string' ? v.slice(0, max) : ''; }
    function safeNum(v)      { const n = Number(v); return (isFinite(n) && n >= 0) ? n : 0; }

    const products = Array.isArray(raw.products) ? raw.products.filter(p => {
      return p && typeof p === 'object' && safeId(p.id) && typeof p.name === 'string' && p.name.trim();
    }).map(p => ({
      id: safeId(p.id),
      name: safeStr(p.name, MAX_NAME),
      description: typeof p.description === 'string' ? safeStr(p.description, 500) : null,
      barcode: typeof p.barcode === 'string' ? safeStr(p.barcode, 64) : null,
      price: safeNum(p.price),
      cost: safeNum(p.cost),
      qty: safeNum(p.qty),
      category: safeStr(p.category || 'Others', MAX_CAT),
      image:  typeof p.image  === 'string' ? safeStr(p.image,  4096) : null,
      image2: typeof p.image2 === 'string' ? safeStr(p.image2, 4096) : null,
      icon:   typeof p.icon   === 'string' ? safeStr(p.icon,   10)   : null,
      createdAt: typeof p.createdAt === 'number' ? p.createdAt : Date.now(),
      updatedAt: typeof p.updatedAt === 'number' ? p.updatedAt : Date.now(),
      serverUpdatedAt: typeof p.serverUpdatedAt === 'number' ? p.serverUpdatedAt : null,
      localImageRefs: p.localImageRefs && typeof p.localImageRefs === 'object'
        ? {
            img1: typeof p.localImageRefs.img1 === 'string' ? safeStr(p.localImageRefs.img1, 128) : null,
            img2: typeof p.localImageRefs.img2 === 'string' ? safeStr(p.localImageRefs.img2, 128) : null
          } : null,
      syncConflict: p.syncConflict === true
    })) : [];

    const sales = Array.isArray(raw.sales) ? raw.sales.filter(s =>
      s && typeof s === 'object' && safeId(s.id)
    ).map(s => ({
      id: safeId(s.id),
      productId: safeStr(s.productId || '', MAX_ID),
      qty: safeNum(s.qty),
      price: safeNum(s.price),
      cost: safeNum(s.cost),
      ts: typeof s.ts === 'number' ? s.ts : Date.now()
    })) : [];

    const notes = Array.isArray(raw.notes) ? raw.notes.filter(n =>
      n && typeof n === 'object'
    ).map(n => ({
      id: typeof n.id === 'string' ? safeStr(n.id, MAX_ID) : noteUid(),
      title: safeStr(n.title || '', MAX_NAME),
      content: safeStr(n.content || '', 10000),
      ts: typeof n.ts === 'number' ? n.ts : Date.now(),
      updatedAt: typeof n.updatedAt === 'number' ? n.updatedAt : null,
      serverUpdatedAt: typeof n.serverUpdatedAt === 'number' ? n.serverUpdatedAt : null,
      syncConflict: n.syncConflict === true
    })) : [];

    const categories = Array.isArray(raw.categories)
      ? raw.categories.filter(c => typeof c === 'string' && c.trim()).map(c => safeStr(c.trim(), MAX_CAT))
      : [];

    const logs = Array.isArray(raw.logs) ? raw.logs.filter(l =>
      l && typeof l === 'object'
    ).slice(0, 500).map(l => ({
      id: typeof l.id === 'string' ? safeStr(l.id, MAX_ID) : uid(),
      action: safeStr(l.action || '', 50),
      details: safeStr(l.details || '', MAX_STR),
      user: safeStr(l.user || '', 100),
      ts: typeof l.ts === 'number' ? l.ts : Date.now()
    })) : [];

    return { products, sales, notes, categories, logs, changes: [] };
  }
  // ────────────────────────────────────────────────────────────────────────────

  function loadLocalData(uid = null) {
    const localKey = uid ? LOCAL_KEY_PREFIX + uid : LOCAL_KEY_PREFIX + 'anon';
    let validated = null;
    try {
      const localRaw = localStorage.getItem(localKey);
      if (localRaw) {
        const parsed = JSON.parse(localRaw);
        validated = validateLoadedState(parsed);
      }
    } catch (e) { errlog('Failed to parse local data', e); }
    if (validated) {
      state = {
        products: validated.products,
        sales: validated.sales,
        changes: [],
        notes: validated.notes,
        categories: validated.categories.length > 0 ? validated.categories : [...DEFAULT_CATEGORIES],
        logs: validated.logs
      };
    } else {
      state = { products: [], sales: [], changes: [], notes: [], categories: [...DEFAULT_CATEGORIES], logs: [] };
    }
    initAppUI();
  }

  // ── fetchAllRows ──────────────────────────────────────────────────────────
  // Supabase silently caps every query at 1 000 rows. For tables that can grow
  // beyond that (products, notes) we must page through with .range() until we
  // get back fewer rows than the page size, then concat.
  // Usage: await fetchAllRows(supabase.from('products').select('*').eq('user_id', uid))
  // The builder is cloned per page via .range() — the original chain is reused
  // as a template (Supabase JS builders are immutable, each .range() returns a
  // new builder).
  function getPendingProductIds(pendingChanges) {
    const actions = Array.isArray(pendingChanges) ? pendingChanges : [];
    const pendingTypes = new Set([
      'updateProduct', 'addProduct', 'addStock', 'adjustStock', 'removeProduct'
    ]);
    const productIds = new Set();

    actions.forEach(action => {
      if (!action || !action.item) return;
      if (pendingTypes.has(action.type)) {
        const id = action.item.id || action.item.productId;
        if (id != null) productIds.add(String(id));
        return;
      }
      // Sales mutate product stock as part of the same server transaction.
      // Protect that product from a stale cloud product row until the sale
      // add/reversal has been durably acknowledged.
      if ((action.type === 'addSale' || action.type === 'removeSale') &&
          action.item.productId != null) {
        productIds.add(String(action.item.productId));
      }
    });

    return productIds;
  }

  async function fetchAllRows(baseQuery, pageSize = 1000) {
    let all = [];
    let from = 0;
    while (true) {
      const { data, error } = await baseQuery.range(from, from + pageSize - 1);
      if (error) throw error;
      if (!data || data.length === 0) break;
      all = all.concat(data);
      if (data.length < pageSize) break; // last page
      from += pageSize;
    }
    return all;
  }

  // Concurrent callers for the same vendor await one real push+pull result.
  // A second account must never inherit another vendor's sync result.
  let _syncRunSequence = 0;
  let _syncBlockingOverlayActive = false;
  let _syncInProgressRunId = null;
  let _syncBlockingOverlayRunId = null;

  async function syncCloudData(user, options = {}) {
    const requestedUserId = user && user.id ? String(user.id) : null;
    if (syncCloudInFlightPromise) {
      if (syncCloudInFlightUserId === requestedUserId) return syncCloudInFlightPromise;
      const staleAccountRun = syncCloudInFlightPromise;
      _syncRunSequence += 1;
      try { await staleAccountRun; } catch (_) {}
      if (!currentUser || String(currentUser.id || '') !== String(requestedUserId || '')) {
        return { ok: false, pullOk: false, skipped: true, reason: 'stale-account-request' };
      }
      if (syncCloudInFlightPromise) {
        if (syncCloudInFlightUserId === requestedUserId) return syncCloudInFlightPromise;
        return { ok: false, pullOk: false, skipped: true, reason: 'another-account-sync-started' };
      }
    }

    const runId = ++_syncRunSequence;
    const runPromise = syncCloudDataInternal(user, Object.assign({}, options, { _syncRunId: runId }));
    const timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
    let timeoutId = null;
    let boundedPromise;
    boundedPromise = Promise.race([
      runPromise.then(
        value => ({ status: 'resolved', value: value }),
        error => ({ status: 'rejected', error: error })
      ),
      new Promise(resolve => {
        timeoutId = setTimeout(() => resolve({ status: 'timeout' }), timeoutMs);
      })
    ]).then(outcome => {
      if (outcome.status === 'timeout') {
        // Invalidate the late run before allowing a retry. Its continuation
        // checks this generation before applying any fetched state.
        if (_syncRunSequence === runId) {
          _syncRunSequence += 1;
          if (_syncInProgressRunId === runId) {
            isSyncInProgress = false;
            _syncInProgressRunId = null;
          }
          if (_syncBlockingOverlayActive && _syncBlockingOverlayRunId === runId) {
            showLoading(false);
            _syncBlockingOverlayActive = false;
            _syncBlockingOverlayRunId = null;
          }
        }
        return {
          ok: false, pullOk: false, skipped: true, timedOut: true,
          reason: 'timeout',
          error: 'Cloud sync is taking longer than expected. You can keep using QuickShop; retry sync when ready.'
        };
      }
      if (outcome.status === 'rejected') throw outcome.error;
      return outcome.value;
    }).finally(() => {
      if (timeoutId) clearTimeout(timeoutId);
      if (syncCloudInFlightPromise === boundedPromise) {
        syncCloudInFlightPromise = null;
        syncCloudInFlightUserId = null;
      }
    });

    syncCloudInFlightUserId = requestedUserId;
    syncCloudInFlightPromise = boundedPromise;
    return await boundedPromise;
  }
  function isRetryableCloudSyncError(error) {
    if (!error) return false;
    const status = Number(error.status || error.statusCode || 0);
    if (status === 408 || status === 425 || status === 429 || status >= 500) return true;
    const code = String(error.code || '').toUpperCase();
    if (/^(08|53|57P01|57P02|57P03)/.test(code)) return true;
    const message = String(error.message || error).toLowerCase();
    return message.includes('network') ||
      message.includes('failed to fetch') ||
      message.includes('fetch failed') ||
      message.includes('timeout') ||
      message.includes('timed out') ||
      message.includes('connection') ||
      message.includes('offline') ||
      message.includes('aborted');
  }

  function shouldShowBlockingSyncOverlay(user, localState, storage, body) {
    if (!user || !body || !body.classList ||
        !body.classList.contains('mode-app') ||
        body.classList.contains('qs-cat-early')) return false;
    const data = localState || {};
    const hasLocalData = !!(
      (data.products && data.products.length) ||
      (data.sales && data.sales.length) ||
      (data.notes && data.notes.length) ||
      (data.logs && data.logs.length)
    );
    let initialSyncAlreadyCompleted = false;
    try {
      initialSyncAlreadyCompleted = storage.getItem('qs_initial_sync_complete_' + user.id) === 'true';
    } catch (_) {}
    return !hasLocalData && !initialSyncAlreadyCompleted;
  }

  function renderActiveViewAfterSync() {
    const activePanel = document.querySelector('.panel.active');
    const activeView = activePanel ? activePanel.id : 'homePanel';
    if (activeView === 'homePanel') {
      renderChips();
      renderDashboard();
      renderProducts();
    } else if (activeView === 'inventoryPanel') {
      renderInventory();
    } else if (activeView === 'notesPanel') {
      renderNotes();
    } else if (activeView === 'reportsPanel') {
      renderReports();
    } else if (activeView === 'settingsPanel') {
      renderCategoryEditor();
    }
  }

  async function syncCloudDataInternal(user, options = {}) {
    if (!user || !getClient() || !navigator.onLine) {
      const reason = !navigator.onLine ? 'offline' : 'not-ready';
      if (reason === 'offline') log('Offline, cloud sync not completed; changes remain queued.');
      return {
        ok: false, pullOk: false, skipped: true, reason,
        error: reason === 'offline'
          ? 'Offline — changes remain queued until the connection returns.'
          : 'Cloud sync is not ready. Please sign in and try again.'
      };
    }
    const forceSync = options.force === true;
    const AUTO_SYNC_COOLDOWN_MS = 15000;
    if (!forceSync && Date.now() - _lastSyncAt < AUTO_SYNC_COOLDOWN_MS) {
      return { ok: true, skipped: true, reason: 'recent-sync' };
    }
    if (isSyncInProgress) {
      return { ok: false, pullOk: false, skipped: true, reason: 'already-syncing',
        error: 'A cloud sync is already in progress.' };
    }
    isSyncInProgress = true;
    _syncInProgressRunId = options._syncRunId == null ? null : options._syncRunId;
    const ownerSyncRunId = _syncInProgressRunId;
    const shouldBlockForInitialSync = shouldShowBlockingSyncOverlay(user, state, localStorage, document.body);
    if (shouldBlockForInitialSync) {
      showLoading(true, 'Syncing your data for the first time...');
      _syncBlockingOverlayActive = true;
      _syncBlockingOverlayRunId = ownerSyncRunId;
    } else if (options.suppressToast !== true) {
      toast('Syncing data...', 'info', 1800);
    }
    const isCurrentSyncRun = () => !options._syncRunId || options._syncRunId === _syncRunSequence;
    // Callers (Sync Now, pull-to-refresh) need the real outcome instead of
    // assuming success — record it here instead of only toasting internally.
    let pendingResult = null;
    let cloudProductCount = null;
    let syncError = null;
    try {
      if (window.qsdb && window.qsdb.syncPendingToSupabase) pendingResult = await window.qsdb.syncPendingToSupabase();
      if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
      const supabase = getClient();
      // products and notes use fetchAllRows to page past Supabase's 1 000-row
      // silent cap. sales/categories/logs are range-bounded or small by design.
      const [cloudProductRows, salesRes, cloudNoteRows, categoriesRes, logsRes] = await Promise.all([
        fetchAllRows(supabase.rpc('get_my_products')),
        supabase.from('sales').select('*').eq('user_id', user.id)
          .gte('sale_date', new Date(Date.now() - 90 * 24 * 60 * 60 * 1000).toISOString()),
        fetchAllRows(supabase.from('notes').select('*').eq('user_id', user.id)),
        supabase.from('categories').select('*').eq('user_id', user.id),
        supabase.from('audit_logs').select('*').eq('user_id', user.id).order('created_at', { ascending: false }).limit(200)
      ]);
      if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
      const cloudProducts = (cloudProductRows || []).map(p => ({
        id: p.id, name: p.name, barcode: p.barcode, price: p.price, cost: p.cost, qty: p.qty,
        category: p.category || 'Others', image: p.image_url, image2: p.image_url2 || null, icon: p.icon,
        description: p.description || null,
        createdAt: new Date(p.created_at).getTime(),
        updatedAt: p.updated_at ? new Date(p.updated_at).getTime() : new Date(p.created_at).getTime(),
        serverUpdatedAt: p.updated_at ? new Date(p.updated_at).getTime() : null
      }));
      cloudProductCount = cloudProducts.length;
      const cloudSales = (salesRes.data || []).map(s => ({
        id: s.id, productId: s.product_id, qty: s.qty, price: s.price, cost: s.cost,
        ts: new Date(s.sale_date).getTime(),
        productName: s.product_name || null,
        barcode: s.barcode || null,
        category: s.category || null,
        paymentMethod: s.payment_method || null
      }));
      const cloudNotes = (cloudNoteRows || []).map(n => ({
        id: n.id, title: n.title, content: n.content,
        ts: new Date(n.created_at).getTime(),
        updatedAt: n.updated_at ? new Date(n.updated_at).getTime() : null,
        serverUpdatedAt: n.updated_at ? new Date(n.updated_at).getTime() : null
      }));
      const cloudCategories = (categoriesRes.data || []).map(c => c.name);
      const cloudLogs = (logsRes.data || []).map(l => ({
        id: l.id, action: l.action, details: l.details, user: l.performed_by,
        ts: new Date(l.created_at).getTime()
      }));
      const pendingChanges = (window.qsdb && await (
        typeof window.qsdb.getStablePending === 'function'
          ? window.qsdb.getStablePending(user.id)
          : window.qsdb.getAllPending(user.id)
      )) || [];
      if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
      const pendingProductIds = getPendingProductIds(pendingChanges);
      const productMap = new Map((state.products || []).map(p => [p.id, p]));
      cloudProducts.forEach(p => {
        if (pendingProductIds.has(p.id)) return;
        const local = productMap.get(p.id);
        const localServerMs = local && Number.isFinite(Number(local.serverUpdatedAt))
          ? Number(local.serverUpdatedAt) : null;
        const cloudServerMs = Number.isFinite(Number(p.serverUpdatedAt))
          ? Number(p.serverUpdatedAt) : null;

        // A successful mutation is authoritative at the server timestamp returned
        // by its RPC. A pull that is older than that version must never roll the
        // just-confirmed local state backwards. This also protects against a
        // read-replica/read-routing lag window after a write.
        if (localServerMs != null && cloudServerMs != null && cloudServerMs < localServerMs) {
          return;
        }
        productMap.set(p.id, p);
      });
      const cloudProductIds = new Set(cloudProducts.map(p => p.id));
      // Keep product if: it exists in cloud OR it's pending upload to cloud (never discard unsynced work)
      state.products = Array.from(productMap.values()).filter(p =>
        cloudProductIds.has(p.id) || pendingProductIds.has(p.id)
      );
      // Sales merge: cloud returns only the last 90 days. Preserve local sales
      // outside that window — they are valid for historical reports and exports.
      const salesCutoff = Date.now() - 90 * 24 * 60 * 60 * 1000;
      state.sales = mergeSalesWithPendingMutations(
        state.sales, cloudSales, pendingChanges, salesCutoff
      );
      // Pending note mutations take precedence over cloud rows. A pull racing an
      // offline edit must not replace its local draft before compare-and-set.
      const pendingNoteIds = new Set(pendingChanges
        .filter(c => c && ['addNote','updateNote','removeNote'].includes(c.type) && c.item && c.item.id)
        .map(c => String(c.item.id)));
      const cloudNoteIds = new Set(cloudNotes.map(n => String(n.id)));
      const cloudNotesToUse = cloudNotes.filter(n => !pendingNoteIds.has(String(n.id)));
      const localPendingNotes = (state.notes || []).filter(n => pendingNoteIds.has(String(n.id)));
      const localOnlyNotes = (state.notes || []).filter(n =>
        !cloudNoteIds.has(String(n.id)) && !pendingNoteIds.has(String(n.id)));
      state.notes = [...cloudNotesToUse, ...localPendingNotes, ...localOnlyNotes];
      // Upgrade legacy local-only notes into the durable queue. This is insert-only
      // on the server (expectedUpdatedAt=null); an existing cloud ID conflicts
      // rather than being overwritten by stale local content.
      if (window.qsdb && typeof window.qsdb.addPendingChange === 'function') {
        for (const localNote of localOnlyNotes) {
          if (pendingNoteIds.has(String(localNote.id))) continue;
          await window.qsdb.addPendingChange({
            type: 'addNote',
            item: Object.assign({}, localNote, { expectedUpdatedAt: null, requestId: noteUid() })
          });
          if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
        }
      }
      state.categories = cloudCategories.length > 0 ? cloudCategories : (state.categories.length > 0 ? state.categories : [...DEFAULT_CATEGORIES]);
      if (cloudLogs.length > 0) {
        const cloudLogIds = new Set(cloudLogs.map(l => l.id));
        const localOnly = (state.logs || []).filter(l => !cloudLogIds.has(l.id));
        state.logs = [...cloudLogs, ...localOnly].sort((a, b) => b.ts - a.ts).slice(0, 200);
      }
      // else: cloud returned nothing — keep local state.logs unchanged
    } catch (e) {
      errlog('syncCloudData failed', e);
      syncError = e;
    }
    finally {
      if (_syncInProgressRunId === ownerSyncRunId) {
        isSyncInProgress = false;
        _syncInProgressRunId = null;
        if (_syncBlockingOverlayActive && _syncBlockingOverlayRunId === ownerSyncRunId) {
          showLoading(false);
          _syncBlockingOverlayActive = false;
          _syncBlockingOverlayRunId = null;
        }
        if (isCurrentSyncRun()) _lastSyncAt = Date.now();
      }
    }
    if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
    // Local-first startup has already painted the shell. Refresh only the
    // visible panel after cloud reconciliation instead of rebuilding all UI.
    renderActiveViewAfterSync();
    if (window.__QS_INVENTORY && typeof window.__QS_INVENTORY.restorePendingProductImagePreviews === 'function') {
      await window.__QS_INVENTORY.restorePendingProductImagePreviews();
      if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
    }
    await saveState();
    if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };

    // A product can be edited while the cloud pull is running. Re-check this
    // vendor's queue after reconciliation and flush any actions that arrived
    // after the initial push, so Sync Now cannot report success ahead of them.
    if (window.qsdb && typeof window.qsdb.getAllPending === 'function' &&
        typeof window.qsdb.syncPendingToSupabase === 'function') {
      try {
        const queuedAfterPull = await window.qsdb.getAllPending(user.id);
        if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
        if (queuedAfterPull && queuedAfterPull.length > 0) {
          pendingResult = await window.qsdb.syncPendingToSupabase();
          if (!isCurrentSyncRun()) return { ok: false, pullOk: false, skipped: true, reason: 'timeout' };
        }
      } catch (queueCheckError) {
        errlog('post-pull pending queue check failed', queueCheckError);
        pendingResult = {
          ok: false,
          failedBatches: ['pending-queue-check'],
          fatalError: queueCheckError && (queueCheckError.message || String(queueCheckError))
        };
      }
    }

    // Decide the user-facing outcome only after the post-pull queue recheck.
    // Earlier push failures may have recovered during that second pass.
    if (options.suppressToast !== true) {
      if (pendingResult && pendingResult.retryable) {
        toast('Your changes are saved on this device. We couldn’t reach the cloud, so we’ll try again later.', 'warning', 5000);
      } else if (pendingResult && pendingResult.ok === false) {
        // Do not call an authoritative rejection a network problem. Specific
        // conflict handlers already explain their own recovery path.
        if (!(pendingResult.failedBatches || []).includes('product-conflicts')) {
          toast('Some changes could not be synced yet. Your local data is still saved; please try Sync again later.', 'warning', 5000);
        }
      } else if (syncError) {
        if (isRetryableCloudSyncError(syncError)) {
          toast('Your changes are saved on this device. We couldn’t reach the cloud, so we’ll try again later.', 'warning', 5000);
        } else {
          toast('Couldn’t sync with the cloud. Your local data is still saved; please try again later.', 'error', 5000);
        }
      } else {
        toast('Data synced from cloud', 'info', 1500);
      }
    }

    const pendingOk = !pendingResult || pendingResult.ok !== false;
    if (!syncError && pendingOk && user && user.id) {
      try { localStorage.setItem('qs_initial_sync_complete_' + user.id, 'true'); } catch (_) {}
    }
    const reasons = [];
    if (pendingResult && pendingResult.failedBatches && pendingResult.failedBatches.length) reasons.push(pendingResult.failedBatches.join(', '));
    if (pendingResult && pendingResult.fatalError) reasons.push(pendingResult.fatalError);
    return {
      ok: !syncError && pendingOk,
      pullOk: !syncError,
      error: syncError ? (syncError.message || String(syncError)) : (reasons.length ? ('upload failed: ' + reasons.join('; ')) : null),
      pendingResult: pendingResult,
      cloudProductCount: cloudProductCount
    };
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §5  AUTH — mapAuthError, initAuthHandlers, initAuth, handleAuthUser, handleAuthLogout
  // ═══════════════════════════════════════════════════════════════════════════
  function mapAuthError(e) {
    if (!e) return 'An error occurred';
    const msg = e.message || String(e);
    if (msg.indexOf('network') !== -1 || msg.indexOf('fetch') !== -1) return 'Network error. Check connection.';
    if (msg.indexOf('already registered') !== -1 || msg.indexOf('already exists') !== -1) return 'Email already registered';
    if (msg.indexOf('Invalid login') !== -1) return 'Invalid email or password';
    if (msg.indexOf('Email not confirmed') !== -1) return 'Please verify your email first';
    if (msg.indexOf('password') !== -1 && msg.indexOf('short') !== -1) return 'Password is too weak (min 6 chars)';
    return msg;
  }

  function createPasswordToggle(inputId) {
    const input = $(inputId);
    if (!input) return null;
    const wrapper = document.createElement('div');
    wrapper.style.cssText = 'position:relative;width:100%;';
    const parent = input.parentNode;
    parent.insertBefore(wrapper, input);
    wrapper.appendChild(input);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.innerHTML = '👁️';
    toggle.style.cssText = 'position:absolute;right:12px;top:50%;transform:translateY(-50%);background:transparent;border:0;font-size:18px;cursor:pointer;padding:4px 8px;opacity:0.7;transition:opacity 0.2s;';
    toggle.addEventListener('mouseover', () => { toggle.style.opacity = '1'; });
    toggle.addEventListener('mouseout', () => { toggle.style.opacity = '0.7'; });
    toggle.addEventListener('click', (e) => {
      e.preventDefault();
      if (input.type === 'password') {
        input.type = 'text';
        toggle.innerHTML = '🙈';
      } else {
        input.type = 'password';
        toggle.innerHTML = '👁️';
      }
    });
    wrapper.appendChild(toggle);
    return toggle;
  }

  function initAuthHandlers() {
    createPasswordToggle('loginPass');
    createPasswordToggle('signupPass');
    createPasswordToggle('signupPassConfirm');
    createPasswordToggle('resetNewPass');
    createPasswordToggle('resetNewPassConfirm');

    const loginForm = $('loginForm');
    if (loginForm) {
      const handleLoginSubmit = async (e) => {
        if (e) e.preventDefault();
        const loginEmail = $('loginEmail'), loginPass = $('loginPass');
        const email = (loginEmail && loginEmail.value || '').trim();
        const pass = (loginPass && loginPass.value) || '';
        if (!validateEmail(email)) { toast('Please enter a valid email', 'error'); if (loginEmail) loginEmail.classList.add('error'); return; }
        if (!pass || pass.length < 6) { toast('Password must be at least 6 characters', 'error'); if (loginPass) loginPass.classList.add('error'); return; }
        try {
          showAuthLoading(); 
          const btnLogin = $('btnLogin');
          disableBtn(btnLogin, true);
          const supabase = getClient();
          if (!supabase) throw new Error('Supabase not initialized');
          const { data, error } = await supabase.auth.signInWithPassword({ email: email, password: pass });
          if (error) throw error;
          // Smart verification check:
          // When Supabase email verification is ON and user hasn't confirmed,
          // both email_confirmed_at and confirmed_at are null.
          // When verification is OFF, Supabase auto-sets confirmed_at.
          // So we only block if BOTH are null — meaning verification is
          // enabled and this user genuinely hasn't confirmed their email.
          const isConfirmed = data.user.email_confirmed_at || data.user.confirmed_at;
          if (!isConfirmed) {
            await supabase.auth.signOut();
            showVerificationNotice(email);
            toast('Please verify your email before logging in', 'error');
            return;
          }
          // Do not expose the vendor shell here. SIGNED_IN is handled by
          // initAuth/handleAuthUser, which loads the authenticated user's
          // scoped local state before enabling mode-app. Activating it here
          // can briefly reveal the previous account's already-rendered home.
          toast('Login successful');
        } catch (e) {
          errlog('login error', e);
          showLoginForm();
          toast(mapAuthError(e), 'error');
        } finally {
          const btnLogin = $('btnLogin');
          disableBtn(btnLogin, false);
          const authLoading = $('authLoading');
          if (authLoading) authLoading.style.display = 'none';
        }
      };

      loginForm.addEventListener('submit', handleLoginSubmit);
      const loginEmail = $('loginEmail');
      const loginPass = $('loginPass');
      if (loginEmail) {
        loginEmail.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleLoginSubmit();
          }
        });
      }
      if (loginPass) {
        loginPass.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleLoginSubmit();
          }
        });
      }
      const _btnLoginEl = $('btnLogin');
      if (_btnLoginEl) _btnLoginEl.addEventListener('click', handleLoginSubmit);
    }

    const btnShowSignup = $('btnShowSignup');
    if (btnShowSignup) btnShowSignup.addEventListener('click', showSignupForm);
    const btnBackToLogin = $('btnBackToLogin');
    if (btnBackToLogin) btnBackToLogin.addEventListener('click', showLoginForm);
    const btnForgotPassword = $('btnForgotPassword');
    if (btnForgotPassword) btnForgotPassword.addEventListener('click', showResetForm);
    const btnBackToLoginFromReset = $('btnBackToLoginFromReset');
    if (btnBackToLoginFromReset) btnBackToLoginFromReset.addEventListener('click', showLoginForm);

    const signupForm = $('signupForm');
    if (signupForm) {
      let signupInFlight = false;
      const handleSignupSubmit = async (e) => {
        if (e) e.preventDefault();
        // The form submit event is the single entry point. Guard repeated taps,
        // Enter presses, and slow mobile networks from creating duplicate requests.
        if (signupInFlight) return;
        const signupName = $('signupName'), signupBusiness = $('signupBusiness');
        const signupEmail = $('signupEmail'), signupPass = $('signupPass'), signupPassConfirm = $('signupPassConfirm');
        const name = (signupName && signupName.value || '').trim();
        const business = (signupBusiness && signupBusiness.value || '').trim();
        const email = (signupEmail && signupEmail.value || '').trim();
        const pass = (signupPass && signupPass.value) || '';
        const passConfirm = (signupPassConfirm && signupPassConfirm.value) || '';
        if (!name) { toast('Please enter your full name', 'error'); if (signupName) signupName.classList.add('error'); return; }
        if (!validateEmail(email)) { toast('Please enter a valid email', 'error'); if (signupEmail) signupEmail.classList.add('error'); return; }
        if (!pass || pass.length < 8) { toast('Password must be at least 8 characters', 'error'); if (signupPass) signupPass.classList.add('error'); return; }
        if (pass !== passConfirm) { toast('Passwords do not match', 'error'); if (signupPassConfirm) signupPassConfirm.classList.add('error'); return; }
        // Only lock submission after synchronous validation passes; invalid input
        // must remain correctable without requiring a page reload.
        signupInFlight = true;
        const btnSignup = $('btnSignup');
        try {
          showAuthLoading();
          disableBtn(btnSignup, true);
          const supabase = getClient();
          if (!supabase) throw new Error('Supabase not initialized');
          // Store the pending referral in auth metadata as a cross-device fallback.
          // The durable local value remains authoritative for the latest valid click.
          var _signupReferral = '';
          try { _signupReferral = localStorage.getItem('qs_pending_referral') || sessionStorage.getItem('qs_referrer_id') || ''; } catch (_) {}
          var _signupReferralIsUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(_signupReferral);
          var _signupReferralIsCode = /^[0-9a-f]{16}$/i.test(_signupReferral);
          const { data, error } = await supabase.auth.signUp({
            email: email, password: pass,
            options: { data: {
              full_name: name,
              business_name: business || null,
              referral_id: _signupReferralIsUuid ? _signupReferral : null,
              referral_code: _signupReferralIsCode ? _signupReferral.toLowerCase() : null
            } }
          });
          if (error) throw error;
          // With Supabase email-confirmation enabled, signUp can intentionally
          // return a user with no identities for an already-registered email.
          // Do not create a profile or claim that a new OTP was sent in that case.
          const returnedUser = data && data.user;
          const isDuplicateOrAlreadyVerified = !!returnedUser && (
            (Array.isArray(returnedUser.identities) && returnedUser.identities.length === 0) ||
            !!returnedUser.email_confirmed_at || !!returnedUser.confirmed_at
          );
          if (isDuplicateOrAlreadyVerified) {
            try { localStorage.removeItem('qs_pending_verification_email'); } catch (_) {}
            showLoginForm();
            toast('This email is already registered or verified. Please sign in or reset your password.', 'error');
            return;
          }
          const user = data && data.user;
          if (!user || !user.id) throw new Error('Signup did not return a valid user');
          // Email confirmation is enabled, so this response may have no session.
          // Keep the submitted profile fields in auth user_metadata; the
          // verified SIGNED_IN/INITIAL_SESSION path hydrates public.profiles.
          // This also works when the user verifies on a different device.

          // Keep the captured referral until authenticated attribution resolves it.

          showVerificationNotice(email);
          toast('Account created — verification email sent. Please verify before logging in.');
        } catch (e) {
          errlog('signup error', e);
          showSignupForm();
          toast(mapAuthError(e), 'error');
        } finally {
          signupInFlight = false;
          disableBtn(btnSignup, false);
          const authLoading = $('authLoading');
          if (authLoading) authLoading.style.display = 'none';
        }
      };

      // signupForm is a div, not a native form, and btnSignup is type="button".
      // Use explicit click/Enter handlers; signupInFlight is the single-request guard.
      const btnSignupSubmit = $('btnSignup');
      if (btnSignupSubmit) btnSignupSubmit.addEventListener('click', handleSignupSubmit);
      ['signupName', 'signupBusiness', 'signupEmail', 'signupPass', 'signupPassConfirm'].forEach(function (id) {
        const field = $(id);
        if (field) field.addEventListener('keydown', function (e) {
          if (e.key === 'Enter') {
            e.preventDefault();
            handleSignupSubmit(e);
          }
        });
      });
    }

    const btnSendReset = $('btnSendReset');
    if (btnSendReset) {
      btnSendReset.addEventListener('click', async function () {
        const resetEmail = $('resetEmail');
        const email = (resetEmail && resetEmail.value || '').trim();
        if (!validateEmail(email)) { toast('Please enter a valid email', 'error'); if (resetEmail) resetEmail.classList.add('error'); return; }
        try {
          showAuthLoading(); disableBtn(btnSendReset, true);
          const supabase = getClient();
          if (!supabase) throw new Error('Supabase not initialized');
          const { error } = await supabase.auth.resetPasswordForEmail(email);
          if (error) throw error;
          try { localStorage.setItem('qs_pending_reset_email', email); } catch (_) {}
          showResetVerifyForm(email);
          toast('6-digit code sent. Check your inbox.');
        } catch (e) {
          errlog('reset error', e);
          showResetForm();
          toast(mapAuthError(e), 'error');
        } finally {
          disableBtn(btnSendReset, false);
          const authLoading = $('authLoading');
          if (authLoading) authLoading.style.display = 'none';
        }
      });
    }

    const btnResendVerification = $('btnResendVerification');
    if (btnResendVerification) {
      btnResendVerification.addEventListener('click', async function () {
        try {
          const supabase = getClient();
          // Email is always in the DOM — getUser() is null here because the user
          // has no active session (either just signed up, or was signed out after
          // a login attempt with an unverified account). Read from the element
          // that showVerificationNotice() populates instead.
          const emailEl = $('verificationEmail');
          const email = (emailEl && emailEl.textContent || '').trim();
          if (!email) { toast('Could not determine your email. Please try signing up again.', 'error'); return; }
          const { error } = await supabase.auth.resend({ type: 'signup', email });
          if (error) throw error;
          try { localStorage.setItem('qs_pending_verification_email', email); } catch (_) {}
          toast('New 6-digit code sent. Check your inbox.');
        } catch (e) { errlog('resend verification error', e); toast('Failed to resend verification. Try again later.', 'error'); }
      });
    }

    const btnCheckVerification = $('btnCheckVerification');
    if (btnCheckVerification) {
      btnCheckVerification.addEventListener('click', async function () {
        const codeEl = $('verificationCode');
        const emailEl = $('verificationEmail');
        const code = (codeEl && codeEl.value || '').replace(/\s/g, '');
        const email = (emailEl && emailEl.textContent || '').trim();
        if (!code || code.length !== 6 || !/^\d{6}$/.test(code)) { toast('Enter the 6-digit code from your email', 'error'); if (codeEl) codeEl.classList.add('error'); return; }
        try {
          showAuthLoading(); disableBtn(btnCheckVerification, true);
          const supabase = getClient();
          if (!supabase) throw new Error('Supabase not initialized');
          const { error } = await supabase.auth.verifyOtp({ email, token: code, type: 'signup' });
          if (error) throw error;
          try { localStorage.removeItem('qs_pending_verification_email'); } catch (_) {}
          // The Supabase SIGNED_IN event owns session activation and shell
          // exposure. Do not reveal the vendor app directly from the OTP form.
          toast('Email verified! Welcome to QuickShop.');
        } catch (e) {
          errlog('verify OTP error', e);
          toast(mapAuthError(e) || 'Invalid or expired code. Try again.', 'error');
          showVerificationNotice(email);
        } finally {
          disableBtn(btnCheckVerification, false);
          const authLoading = $('authLoading');
          if (authLoading) authLoading.style.display = 'none';
        }
      });
    }

    const btnLogoutFromVerification = $('btnLogoutFromVerification');
    if (btnLogoutFromVerification) {
      btnLogoutFromVerification.addEventListener('click', async function () {
        try {
          const supabase = getClient();
          if (supabase) await supabase.auth.signOut();
          toast('Logged out');
          showLoginForm();
        } catch (e) { errlog('logout error', e); toast('Logout failed', 'error'); }
      });
    }

    const btnVerifyReset = $('btnVerifyReset');
    if (btnVerifyReset) {
      btnVerifyReset.addEventListener('click', async function () {
        const codeEl = $('resetCode');
        const newPassEl = $('resetNewPass');
        const newPassConfirmEl = $('resetNewPassConfirm');
        const code = (codeEl && codeEl.value || '').replace(/\s/g, '');
        const newPass = (newPassEl && newPassEl.value) || '';
        const newPassConfirm = (newPassConfirmEl && newPassConfirmEl.value) || '';
        const email = _pendingResetEmail;
        if (!email) { toast('Session expired. Please start over.', 'error'); showResetForm(); return; }
        if (!code || code.length !== 6 || !/^\d{6}$/.test(code)) { toast('Enter the 6-digit code from your email', 'error'); if (codeEl) codeEl.classList.add('error'); return; }
        if (!newPass || newPass.length < 8) { toast('Password must be at least 8 characters', 'error'); if (newPassEl) newPassEl.classList.add('error'); return; }
        if (newPass !== newPassConfirm) { toast('Passwords do not match', 'error'); if (newPassConfirmEl) newPassConfirmEl.classList.add('error'); return; }
        try {
          showAuthLoading(); disableBtn(btnVerifyReset, true);
          const supabase = getClient();
          if (!supabase) throw new Error('Supabase not initialized');
          const { error: otpError } = await supabase.auth.verifyOtp({ email, token: code, type: 'recovery' });
          if (otpError) throw otpError;
          const { error: updateError } = await supabase.auth.updateUser({ password: newPass });
          if (updateError) throw updateError;
          await supabase.auth.signOut();
          _pendingResetEmail = '';
          try { localStorage.removeItem('qs_pending_reset_email'); } catch (_) {}
          toast('Password reset! Please sign in with your new password.');
          showLoginForm();
        } catch (e) {
          errlog('reset verify error', e);
          toast(mapAuthError(e) || 'Invalid or expired code. Try again.', 'error');
        } finally {
          disableBtn(btnVerifyReset, false);
          const authLoading = $('authLoading');
          if (authLoading) authLoading.style.display = 'none';
        }
      });
    }

    // Home navigation is delegated by qs-init.js through one canonical state transition.
    // Do not add a second direct listener here: it can race with the delegated handler.

    const btnBackToResetEmail = $('btnBackToResetEmail');
    if (btnBackToResetEmail) btnBackToResetEmail.addEventListener('click', function () {
      _pendingResetEmail = '';
      try { localStorage.removeItem('qs_pending_reset_email'); } catch (_) {}
      showResetForm();
    });

    // The Sign Out button is created dynamically when the Settings panel renders.
    // The same guarded flow is used at the authenticated vendor-app Back boundary.
    document.addEventListener('click', async function (event) {
      const target = event.target;
      const btnLogout = target && typeof target.closest === 'function'
        ? target.closest('#btnLogout')
        : null;
      if (!btnLogout) return;
      event.preventDefault();
      if (btnLogout.dataset.qsSignoutPending === 'true') return;
      btnLogout.dataset.qsSignoutPending = 'true';
      btnLogout.disabled = true;
      try {
        await requestSignOut();
      } finally {
        if (btnLogout.isConnected) {
          btnLogout.disabled = false;
          delete btnLogout.dataset.qsSignoutPending;
        }
      }
    });
  }

  function showAuthStartupRecovery() {
    const recovery = window.QSBootRecovery;
    // First-time visitors and interrupted OTP/reset flows do not need vendor
    // session recovery. Leave their landing/auth screen visible while the
    // optional vendor runtime waits for Supabase.
    if (!document.body.classList.contains('qs-startup-pending')) {
      if (recovery && typeof recovery.hide === 'function') recovery.hide();
      return false;
    }
    let canUseOffline = false;
    try {
      canUseOffline = !!(recovery && recovery.canUseOfflineSession(localStorage, navigator.onLine));
    } catch (_) {}
    if (canUseOffline) {
      // Offline access is allowed only for the exact locally cached identity.
      // Restore the slim identity too: offline mutations and vendor-scoped
      // queues need the same user ID that was used to load the local snapshot.
      try {
        const cached = JSON.parse(localStorage.getItem('qs_user_cache') || 'null');
        const lastUserId = localStorage.getItem('qs_last_user_id');
        if (!cached || cached.id !== lastUserId) {
          canUseOffline = false;
        } else {
          currentUser = {
            id: cached.id,
            email: typeof cached.email === 'string' ? cached.email : '',
            user_metadata: cached.user_metadata && typeof cached.user_metadata === 'object'
              ? cached.user_metadata
              : {}
          };
          setSupabaseUser(currentUser);
        }
      } catch (_) {
        canUseOffline = false;
      }
      if (canUseOffline) {
        document.body.classList.remove('qs-auth-pending', 'qs-startup-pending');
        document.body.classList.add('mode-app');
        if (recovery && typeof recovery.hide === 'function') recovery.hide();
        return true;
      }
    }
    document.body.classList.remove('mode-app');
    if (recovery && typeof recovery.show === 'function') {
      recovery.show('QuickShop could not verify your session yet. Check your connection and retry. Your locally saved data is not cleared.');
    } else {
      document.body.classList.remove('qs-auth-pending', 'qs-startup-pending');
    }
    return false;
  }

  async function initAuth() {
    const sb = await waitForSupabaseReady(8000);
    if (!sb || !sb.client) {
      log('Supabase client was not ready during startup.');
      showAuthStartupRecovery();
      return;
    }
    const supabase = sb.client;

    // Register the auth listener BEFORE getSession(). Supabase may emit the
    // initial session asynchronously; a failed or stalled getSession must not
    // prevent future SIGNED_IN/SIGNED_OUT events from being observed.
    let _lastHandledUserId = null;
    let _initialSessionEventSeen = false;

    function applyInitialSession(session) {
      if (session && session.user) {
        if (session.user.id !== _lastHandledUserId) {
          _lastHandledUserId = session.user.id;
          handleAuthUser(session.user);
        }
        return;
      }
      if (!showAuthStartupRecovery()) {
        handleAuthLogout({ initialLoad: true });
      }
    }

    try {
      supabase.auth.onAuthStateChange((event, session) => {
        if (event === 'INITIAL_SESSION') {
          _initialSessionEventSeen = true;
          applyInitialSession(session);
          return;
        }
        if (event === 'SIGNED_IN' && session && session.user) {
          _lastHandledUserId = session.user.id;
          handleAuthUser(session.user);
        } else if (event === 'USER_UPDATED' && session && session.user) {
          _lastHandledUserId = session.user.id;
          handleAuthUser(session.user);
        } else if (event === 'SIGNED_OUT') {
          _lastHandledUserId = null;
          handleAuthLogout();
        } else if (event === 'TOKEN_REFRESH_ERROR') {
          console.warn('[QS] Token refresh failed — forcing logout.');
          _lastHandledUserId = null;
          handleAuthLogout();
        }
      });
    } catch (listenerError) {
      errlog('Auth state listener registration failed', listenerError);
      showAuthStartupRecovery();
      return;
    }

    // Bound the first paint wait. The original promise remains observed after a
    // timeout, so a late valid session can still complete the authenticated boot.
    const getSessionPromise = Promise.resolve().then(() => supabase.auth.getSession());
    const recovery = window.QSBootRecovery;
    let result;
    if (recovery && typeof recovery.settleWithin === 'function') {
      result = await recovery.settleWithin(getSessionPromise, 8000);
    } else {
      let timeoutId;
      result = await Promise.race([
        getSessionPromise.then(value => ({ status: 'resolved', value }), error => ({ status: 'rejected', error })),
        new Promise(resolve => { timeoutId = setTimeout(() => resolve({ status: 'timeout' }), 8000); })
      ]);
      clearTimeout(timeoutId);
    }

    if (result.status === 'resolved') {
      const session = result.value && result.value.data ? result.value.data.session : null;
      if (session && session.user) {
        if (session.user.id !== _lastHandledUserId) {
          _lastHandledUserId = session.user.id;
          handleAuthUser(session.user);
        }
      } else if (!_initialSessionEventSeen) {
        applyInitialSession(null);
      }
      return;
    }

    if (result.status === 'rejected') {
      errlog('getSession failed during startup; auth listener remains active', result.error);
    } else {
      errlog('getSession timed out during startup; auth listener remains active');
    }
    showAuthStartupRecovery();
    // Do not unsubscribe or treat timeout as sign-out. The registered listener
    // and the observed getSession promise can still resolve a late auth state.
    getSessionPromise.then(value => {
      const lateSession = value && value.data ? value.data.session : null;
      if (lateSession && lateSession.user && lateSession.user.id !== _lastHandledUserId) {
        _lastHandledUserId = lateSession.user.id;
        handleAuthUser(lateSession.user);
      } else if (!lateSession && !_initialSessionEventSeen) {
        applyInitialSession(null);
      }
    }).catch(error => {
      errlog('Late getSession result failed', error);
    });
  }

  function setSupabaseUser(user) {
    if (!window.__QS_SUPABASE) return;
    var desc = Object.getOwnPropertyDescriptor(window.__QS_SUPABASE, 'user');
    var writable = !desc || (!desc.get && !desc.set && desc.writable !== false);
    if (writable) { try { window.__QS_SUPABASE.user = user; } catch(_) {} }
  }

  const _authTransitionGate = window.QSBootRecovery.createAuthTransitionGate();

  async function handleAuthUser(user) {
    const authTransitionToken = _authTransitionGate.begin(user && user.id);
    const previousUserId = currentUser && currentUser.id;
    if (previousUserId && user && String(previousUserId) !== String(user.id || '')) _syncRunSequence += 1;
    const startupLoading = $('qs-startup-loading');
    if (startupLoading) startupLoading.remove();
    document.body.classList.remove('qs-startup-pending');
    if (window.QSBootRecovery && typeof window.QSBootRecovery.hide === 'function') {
      window.QSBootRecovery.hide();
    }
    currentUser = user;
    setSupabaseUser(user);
    // Mask and clear the previous vendor's rendered state immediately when
    // Supabase reports a different account. The new account's own local
    // snapshot is loaded before the vendor shell is exposed again.
    if (previousUserId && previousUserId !== user.id) {
      document.body.classList.remove('mode-app');
      document.body.classList.add('qs-auth-transition-pending');
      setBottomNavVisible(false);
      loadLocalData(null);
    }
    // Smart check: only block if BOTH fields are null.
    // When verification is OFF, Supabase auto-sets confirmed_at even if
    // email_confirmed_at is null. Checking only email_confirmed_at blocks
    // all users when verification is disabled.
    const isUserConfirmed = user.email_confirmed_at || user.confirmed_at;
    if (!isUserConfirmed) {
      localStorage.removeItem('qs_session_active');
      document.body.classList.remove('qs-auth-pending', 'qs-auth-transition-pending');
      document.body.classList.remove('mode-app'); // auth resolved (unverified)
      const loginScreen = $('loginScreen'), appScreen = document.querySelector('.app');
      if (loginScreen) loginScreen.style.display = 'flex';
      if (appScreen) appScreen.style.display = 'none';
      showVerificationNotice(user.email);
      return;
    }
    // Successful verified authentication ends the signed-out/auth-screen intent.
    try { sessionStorage.removeItem('qs_auth_screen_intent'); } catch (_) {}
    localStorage.setItem('qs_session_active', 'true');
    localStorage.setItem('qs_last_user_id', user.id);

    // Hydrate the profile only after Supabase has supplied a verified session.
    // Bound this setup step so a slow profile RPC cannot strand first login;
    // signup metadata remains durable in auth.users and is retried next login.
    let _profileHydrationTimer = null;
    const _profileHydrationPromise = hydrateSignupProfileFromAuthUser(user).catch(error => {
      errlog('verified signup profile hydration failed', error);
      return false;
    });
    const _profileHydrationResult = await Promise.race([
      _profileHydrationPromise,
      new Promise(resolve => {
        _profileHydrationTimer = setTimeout(() => resolve(false), 5000);
      })
    ]);
    if (_profileHydrationTimer) clearTimeout(_profileHydrationTimer);
    // A newer sign-in or sign-out may have superseded this async auth callback.
    // Never let a stale profile response reveal or hydrate the previous account.
    if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
        !currentUser || currentUser.id !== user.id) return;
    if (_profileHydrationResult === false) {
      toast('Your account is ready. We will finish setting up your store details when the connection is available.', 'info');
    }

    // Cache slim identity so renderSettingsPanel can render fully while offline.
    // Only id, email, and user_metadata — no tokens, no session data.
    try {
      localStorage.setItem('qs_user_cache', JSON.stringify({
        id: user.id,
        email: user.email || '',
        user_metadata: user.user_metadata || {}
      }));
    } catch(_) {}
    // Set Sentry user context — use ID only, never email (no PII in error reports)
    if (typeof Sentry !== 'undefined') {
      Sentry.setUser({ id: user.id });
    }
    const loginScreen = $('loginScreen');
    if (loginScreen) loginScreen.style.display = 'none';
    const userEmailEl = $('userEmail');
    if (userEmailEl) userEmailEl.textContent = user.email || '—';
    const userDisplayNameEl = $('userDisplayName');
    if (userDisplayNameEl) {
      const meta = user.user_metadata || {};
      const displayName = meta.full_name || meta.business_name || '';
      userDisplayNameEl.textContent = displayName ? `Name: ${displayName}` : '';
    }
    loadLocalData(user.id);
    // Only reveal the shell after this account's local state and UI are ready.
    if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
        !currentUser || currentUser.id !== user.id) return;
    document.body.classList.add('mode-app');
    document.body.classList.remove('qs-auth-pending', 'qs-auth-transition-pending'); // auth resolved — allow landing rules to apply
    setBottomNavVisible(true);

    // Show the existing-vendor invitation as soon as the authenticated app
    // shell is available. The profile read is non-blocking and scoped; it does
    // not wait for or initiate another catalogue/storefront fetch.
    if (shouldCheckExistingVendorStoreUpgradeProfile(user) && _storeUpgradeNoticeCheckedUserId !== user.id) {
      _storeUpgradeNoticeCheckedUserId = user.id;
      getUserProfile(user.id).then(function (profile) {
        if (!profile || !currentUser || currentUser.id !== user.id) return;
        showExistingVendorStoreUpgradeLoginNotice(user, profile);
      }).catch(function (error) {
        errlog('store upgrade login notice profile lookup', error);
      });
    }

    const initialSyncResult = await syncCloudData(user, { force: true });
    if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
        !currentUser || currentUser.id !== user.id) return;

    // ── Durable referral attribution ─────────────────────────────────────
    // Pending click survives navigation, refresh, PWA restarts, and OTP delay.
    // Prefer the latest locally captured click; auth metadata is a fallback
    // for users who complete verification on a different device.
    try {
      const _meta = user.user_metadata || {};
      let _pendingReferral = '';
      try {
        _pendingReferral = localStorage.getItem('qs_pending_referral') || '';
        if (!_pendingReferral) _pendingReferral = sessionStorage.getItem('qs_referrer_id') || '';
      } catch (_) {}
      if (!_pendingReferral) {
        let _alreadyAttributed = false;
        try { _alreadyAttributed = localStorage.getItem('qs_referral_attributed_' + user.id) === 'true'; } catch (_) {}
        if (!_alreadyAttributed) _pendingReferral = _meta.referral_code || _meta.referral_id || '';
      }

      const _isRefUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(_pendingReferral);
      const _isRefCode = /^[0-9a-f]{16}$/i.test(_pendingReferral);
      if (_isRefUuid || _isRefCode) {
        let _referrerId = _isRefUuid ? _pendingReferral : null;
        const _refClient = getClient();
        if (_isRefCode && _refClient) {
          const { data: _resolvedRef, error: _resolveError } = await _refClient.rpc('resolve_referral_code', { p_code: _pendingReferral.toLowerCase() });
          if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
              !currentUser || currentUser.id !== user.id) return;
          if (_resolveError) throw _resolveError;
          _referrerId = typeof _resolvedRef === 'string' ? _resolvedRef : null;
          if (!_referrerId) {
            // Well-formed but unknown codes are invalid, not transient failures.
            try { localStorage.removeItem('qs_pending_referral'); sessionStorage.removeItem('qs_referrer_id'); } catch (_) {}
          }
        }
        if (_referrerId && _referrerId !== user.id && _refClient) {
          const { error: _attribError } = await _refClient.rpc('set_my_referrer', { ref_id: _referrerId });
          if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
              !currentUser || currentUser.id !== user.id) return;
          if (_attribError) throw _attribError;
          try {
            localStorage.removeItem('qs_pending_referral');
            sessionStorage.removeItem('qs_referrer_id');
            localStorage.setItem('qs_referral_attributed_' + user.id, 'true');
          } catch (_) {}
        } else if (_referrerId === user.id) {
          // Reject self-referral and discard it so it cannot be retried forever.
          try { localStorage.removeItem('qs_pending_referral'); sessionStorage.removeItem('qs_referrer_id'); } catch (_) {}
        }
      }
    } catch (_referralError) {
      // Keep pending data on transient errors; a later auth event/login retries.
      errlog('referral attribution', _referralError);
    }
    // ── End durable referral attribution ──────────────────────────────────

    // Recovery only: requeue local products when the completed initial pull proves
    // the cloud catalog is empty. Never rewrite the whole catalog on every login.
    if (initialSyncResult && initialSyncResult.pullOk !== false &&
        (!initialSyncResult.pendingResult || initialSyncResult.pendingResult.ok !== false) &&
        initialSyncResult.cloudProductCount === 0 &&
        window.qsdb && window.qsdb.addPendingChange && state.products && state.products.length > 0) {
      try {
        const pending = await window.qsdb.getAllPending(user.id);
        if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
            !currentUser || currentUser.id !== user.id) return;
        const alreadyQueued = new Set(pending.map(p => p.item && (p.item.id || p.item.productId)).filter(Boolean));
        for (const p of state.products) {
          if (!alreadyQueued.has(p.id)) {
            await window.qsdb.addPendingChange({ type: 'addProduct', item: p });
            if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
                !currentUser || currentUser.id !== user.id) return;
          }
        }
        if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
            !currentUser || currentUser.id !== user.id) return;
        await window.qsdb.syncPendingToSupabase();
        if (!_authTransitionGate.isCurrent(authTransitionToken, user.id) ||
            !currentUser || currentUser.id !== user.id) return;
      } catch(e) { errlog('bootstrap product push failed', e); }
    }
    document.dispatchEvent(new Event('qs:user:auth'));

    // If settings panel is active, re-render it now that currentUser is set.
    // Without this, navigating to settings before auth resolves leaves
    // the panel blank permanently until the vendor navigates away and back.
    const settingsPanel = $('settingsPanel');
    if (settingsPanel && settingsPanel.classList.contains('active')) {
      renderSettingsPanel();
    }
  }

  let _signOutRequestInProgress = false;

  async function requestSignOut() {
    if (_signOutRequestInProgress) return false;
    _signOutRequestInProgress = true;
    try {
      const confirmed = await showConfirm({
        title: 'Sign Out',
        message: 'Are you sure you want to sign out?',
        okText: 'Sign Out',
        okDanger: true
      });
      if (!confirmed) return false;

      // Supabase emits SIGNED_OUT immediately for local scope. Keep this marker
      // until the next cold INITIAL_SESSION handler consumes it.
      try {
        sessionStorage.setItem('qs_show_auth_after_signout', 'true');
        sessionStorage.setItem('qs_auth_screen_intent', 'true');
      } catch (_) {}

      const supabase = getClient();
      let signOutError = null;
      try {
        if (supabase) {
          const result = await supabase.auth.signOut({ scope: 'local' });
          signOutError = result && result.error ? result.error : null;
        }
      } catch (e) {
        signOutError = e;
      } finally {
        ['qs_session_active', 'qs_last_user_id', 'qs_user_cache'].forEach((key) => {
          try { localStorage.removeItem(key); } catch (_) {}
        });
        try {
          Object.keys(localStorage).forEach((key) => {
            if (/^sb-.+-auth-token$/.test(key)) localStorage.removeItem(key);
          });
        } catch (_) {}
        currentUser = null;
        document.body.classList.remove('mode-app', 'qs-auth-pending', 'qs-auth-transition-pending', 'qs-startup-pending');
        document.body.classList.add('qs-show-auth');
        // Replace the current vendor entry with an explicit signed-out auth entry.
        try {
          const current = history.state && typeof history.state === 'object' ? history.state : {};
          const next = Object.assign({}, current);
          delete next.qsVendorApp;
          delete next.qsView;
          next.qsScreen = 'auth';
          history.replaceState(next, '', window.location.href);
        } catch (_) {}
        if (signOutError) errlog('Supabase signout returned an error; local app session cleared', signOutError);
        toast('Signed out');
        window.location.replace(window.location.pathname);
      }
      return true;
    } finally {
      _signOutRequestInProgress = false;
    }
  }

  function handleAuthLogout(options = {}) {
    _authTransitionGate.invalidate();
    _syncRunSequence += 1;
    const startupLoading = $('qs-startup-loading');
    if (startupLoading) startupLoading.remove();
    if (window.QSBootRecovery && typeof window.QSBootRecovery.hide === 'function') {
      window.QSBootRecovery.hide();
    }
    currentUser = null;
    setSupabaseUser(null);
    localStorage.removeItem('qs_session_active');
    localStorage.removeItem('qs_last_user_id');
    localStorage.removeItem('qs_user_cache');
    // Clear Sentry user so subsequent errors aren't attributed to the old user
    if (typeof Sentry !== 'undefined') {
      Sentry.setUser(null);
    }
    document.body.classList.remove('qs-auth-pending', 'qs-auth-transition-pending', 'qs-startup-pending');
    document.body.classList.remove('mode-app'); // auth resolved (logged out)
    // Restore interrupted auth steps after cold reload/app eviction on mobile.
    // Low-memory browsers can discard the page while the user switches to Gmail.
    let _pendingVerificationEmail = '';
    let _savedResetEmail = '';
    try {
      _pendingVerificationEmail = (localStorage.getItem('qs_pending_verification_email') || '').trim();
      _savedResetEmail = (localStorage.getItem('qs_pending_reset_email') || '').trim();
    } catch (_) {}

    // Keep the explicit sign-out marker through the immediate SIGNED_OUT event.
    // Only the following cold INITIAL_SESSION check is allowed to consume it.
    let _explicitSignOut = false;
    try {
      _explicitSignOut = sessionStorage.getItem('qs_show_auth_after_signout') === 'true';
      if (options.initialLoad) sessionStorage.removeItem('qs_show_auth_after_signout');
    } catch (_) {}
    // Pending verification/reset steps remain on auth so users can resume.
    let _authScreenIntent = false;
    try { _authScreenIntent = sessionStorage.getItem('qs_auth_screen_intent') === 'true'; } catch (_) {}
    if (options.initialLoad && !_explicitSignOut && !_authScreenIntent &&
        !_pendingVerificationEmail && !_savedResetEmail &&
        typeof window.__qs_showLanding === 'function') {
      window.__qs_showLanding();
    } else {
      document.body.classList.add('qs-show-auth'); // explicit sign-out / pending auth flow
      const loginScreen = $('loginScreen'), appScreen = document.querySelector('.app');
      if (loginScreen) loginScreen.style.display = 'flex';
      if (appScreen) appScreen.style.display = 'none';
      if (_pendingVerificationEmail) {
        showVerificationNotice(_pendingVerificationEmail);
      } else if (_savedResetEmail) {
        showResetVerifyForm(_savedResetEmail);
      } else {
        showLoginForm();
      }
    }
    setBottomNavVisible(false);
    const userEmailEl = $('userEmail'), userDisplayNameEl = $('userDisplayName');
    if (userEmailEl) userEmailEl.textContent = '—';
    if (userDisplayNameEl) userDisplayNameEl.textContent = '';
    loadLocalData(null);
    showLoading(false);
  }

  function initOnlineOfflineHandlers() {
    window.addEventListener('online', () => {
      toast('Back online — syncing...', 'info');
      if (currentUser) syncCloudData(currentUser);
    });
    window.addEventListener('offline', () => {
      toast('You are offline. Changes will sync when reconnected.', 'warning', 4000);
    });
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §6  SCANNER — barcode, smart scan
  // ═══════════════════════════════════════════════════════════════════════════
  function stopScanner() {
    if (window.__QS_INVENTORY) window.__QS_INVENTORY.stopScanner();
  }

  function handleScanResult(result) {
    // Moved to inventory.js
  }

  async function startScanner(mode = 'form') {
    if (window.__QS_INVENTORY) return window.__QS_INVENTORY.startScanner(mode);
  }

  function initBarcodeScannerHandlers() {
    // Moved to inventory.js — called via initAll()
  }

  function hideSmartModal() {
    // Moved to inventory.js
  }

  function initSmartScannerHandlers() {
    // Moved to inventory.js — called via initAll()
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §7  INVENTORY — PRODUCTS — chips, renderProducts, openModalFor, doAddStock,
  //                            doSell, undoLastFor, activityLog, auditLog
  // ═══════════════════════════════════════════════════════════════════════════
  function renderChips() {
    try {
    const chipsEl = $('chips');
    if (!chipsEl) return;
    chipsEl.innerHTML = '';
    const displayCategories = ['All', ...state.categories];
    displayCategories.forEach(c => {
      const btn = document.createElement('button');
      btn.className = 'chip' + (c === activeCategory ? ' active' : '');
      btn.type = 'button';
      btn.textContent = c;
      btn.addEventListener('click', function () { activeCategory = c; renderChips(); renderProducts(); });
      chipsEl.appendChild(btn);
    });
    } catch(e) { errlog('renderChips', e); }
  }

  let searchTimer = null;
  function scheduleRenderProducts() { clearTimeout(searchTimer); searchTimer = setTimeout(renderProducts, 120); }

  function renderProducts() {
    try {
    const productListEl = $('productList'), headerSearch = $('headerSearchInput');
    if (!productListEl) return;
    productListEl.innerHTML = '';
    const q = (headerSearch && headerSearch.value.trim().toLowerCase()) || '';
    const items = (state.products || []).filter(p => {
      if (activeCategory !== 'All' && (p.category || 'Others') !== activeCategory) return false;
      if (q && !(((p.name || '').toLowerCase().includes(q)) || ((p.barcode || '') + '').includes(q))) return false;
      return true;
    });
    if (!items.length) {
      const no = document.createElement('div');
      no.className = 'small';
      no.style.padding = '14px';
      no.style.background = 'var(--card-glass)';
      no.style.borderRadius = '12px';
      no.style.border = '1px solid var(--border-glass)';
      no.textContent = 'No products — add from Inventory or load demo';
      productListEl.appendChild(no);
      return;
    }
    for (const p of items) {
      const card = document.createElement('div');
      card.className = 'product-card';
      const thumb = document.createElement('div');
      thumb.className = 'p-thumb';
      if (p.image) {
        const img = document.createElement('img');
        img.src = p.image;
        img.alt = p.name || 'thumb';
        img.crossOrigin = 'anonymous';
        thumb.appendChild(img);
      } else {
        thumb.textContent = (p.icon && p.icon.length) ? p.icon : ((p.name || '').split(' ').map(s => s[0]).slice(0,2).join('').toUpperCase());
      }
      const info = document.createElement('div');
      info.className = 'p-info';
      const nameEl = document.createElement('div');
      nameEl.className = 'p-name';
      nameEl.textContent = p.name || 'Unnamed';
      const subEl = document.createElement('div');
      subEl.className = 'p-sub';
      const qtyText = (typeof p.qty === 'number') ? `${p.qty} in stock` : '—';
      subEl.textContent = `${qtyText} • ${fmt(p.price || 0)}` + (p.barcode ? (' • Barcode: ' + p.barcode) : '');
      info.appendChild(nameEl);
      info.appendChild(subEl);
      const actions = document.createElement('div');
      actions.className = 'p-actions';
      const group = document.createElement('div');
      group.className = 'p-actions-row';
      const sell = document.createElement('button');
      sell.className = 'btn-sell';
      sell.type = 'button';
      sell.textContent = 'Sell';
      sell.dataset.id = p.id;
      sell.dataset.action = 'sell';
      const undo = document.createElement('button');
      undo.className = 'btn-undo';
      undo.type = 'button';
      undo.textContent = 'Undo';
      undo.dataset.id = p.id;
      undo.dataset.action = 'undo';
      group.appendChild(sell);
      group.appendChild(undo);
      actions.appendChild(group);
      card.appendChild(thumb);
      card.appendChild(info);
      card.appendChild(actions);
      productListEl.appendChild(card);
    }
    } catch(e) { errlog('renderProducts', e); const el=$('productList'); if(el){el.innerHTML='';const d=document.createElement('div');d.className='small';d.style.padding='14px';d.textContent='Display error — pull to refresh.';el.appendChild(d);} }
  }

  function initProductListHandlers() {
    const productListEl = $('productList');
    if (productListEl) {
      productListEl.addEventListener('click', function (ev) {
        const btn = ev.target.closest('button');
        if (!btn) return;
        const act = btn.dataset.action, id = btn.dataset.id;
        if (act === 'sell') { openModalFor('sell', id); return; }
        if (act === 'undo') { undoLastFor(id); return; }
      });
    }
  }

  function openModalFor(mode, productId) {
    const p = (state.products || []).find(x => x.id === productId);
    if (!p) { toast('Product not found', 'error'); return; }
    modalContext = { mode, productId, paymentMethod: null };

    const titleEl  = $('modalTitle');
    const itemEl   = $('modalItem');
    const metaEl   = $('modalMeta');
    const totalEl  = $('modalTotal');
    const qtyEl    = $('modalQty');
    const payRow   = $('modalPayRow');
    const payLabel = $('modalPayLabel');
    const confirm  = $('modalConfirm');

    const isSell = mode === 'sell';

    if (titleEl) titleEl.textContent = isSell ? 'Sell item' : 'Restock';
    if (confirm) confirm.textContent = isSell ? 'Confirm sale' : 'Confirm restock';

    if (itemEl) itemEl.textContent = p.name;

    if (metaEl) {
      metaEl.innerHTML = '';
      const badge = document.createElement('span');
      badge.className = 'modal-cat-badge';
      badge.textContent = p.category || 'General';
      const stock = document.createElement('span');
      stock.className = 'modal-stock-text';
      stock.textContent = typeof p.qty === 'number' ? p.qty + ' in stock' : 'stock unknown';
      metaEl.appendChild(badge);
      metaEl.appendChild(stock);
    }

    if (qtyEl) qtyEl.value = 1;

    if (totalEl) {
      totalEl.style.display = isSell ? '' : 'none';
      if (isSell) totalEl.textContent = 'Total \u2014 ' + fmt(window.n(p.price) * 1);
    }

    const modalErrorEl = $('modalError');
    if (modalErrorEl) modalErrorEl.textContent = '';
    if (payRow)   payRow.style.display   = isSell ? 'flex'  : 'none';
    if (payLabel) payLabel.style.display = isSell ? 'block' : 'none';

    [$('modalPayCash'), $('modalPayTransfer')].forEach(function(btn) {
      if (btn) btn.classList.remove('active');
    });

    if (confirm) confirm.disabled = isSell;

    showModal();
  }

  // FIX 3: _modalConfirmLock prevents double-click race that could trigger two sells.
  let _modalConfirmLock = false;
  function initModalHandlers() {
    const modalCancel = $('modalCancel');
    if (modalCancel) modalCancel.addEventListener('click', hideModal);

    const modalBackdropEl = $('modalBackdrop');
    if (modalBackdropEl) {
      modalBackdropEl.addEventListener('click', function (e) {
        if (e.target && e.target.id === 'modalBackdrop') hideModal();
      });
    }

    // Live total update as qty changes
    const modalQtyEl = $('modalQty');
    if (modalQtyEl) {
      modalQtyEl.addEventListener('input', function () {
        if (!modalContext || modalContext.mode !== 'sell') return;
        const p = state.products.find(x => x.id === modalContext.productId);
        if (!p) return;
        const q = Math.max(1, Math.floor(window.n(this.value)));
        const totalEl = $('modalTotal');
        if (totalEl) totalEl.textContent = 'Total \u2014 ' + fmt(window.n(p.price) * q);
      });
    }

    // Payment method toggle buttons
    [$('modalPayCash'), $('modalPayTransfer')].forEach(function (btn) {
      if (!btn) return;
      btn.addEventListener('click', function () {
        if (!modalContext) return;
        modalContext.paymentMethod = this.dataset.method;
        [$('modalPayCash'), $('modalPayTransfer')].forEach(function (b) {
          if (b) b.classList.remove('active');
        });
        this.classList.add('active');
        const confirm = $('modalConfirm');
        if (confirm) confirm.disabled = false;
      });
    });

    const modalConfirm = $('modalConfirm');
    if (modalConfirm) {
      modalConfirm.addEventListener('click', async function () {
        if (_modalConfirmLock) return;
        _modalConfirmLock = true;
        modalConfirm.disabled = true;
        try {
          if (!modalContext) { hideModal(); return; }
          const qtyEl = $('modalQty');
          const q = Math.max(1, Math.floor(window.n(qtyEl && qtyEl.value)));
          if (modalContext.mode === 'sell') {
            const p = state.products.find(x => x.id === modalContext.productId);
            if (!p) { toast('Product not found.', 'error'); hideModal(); return; }
            if (typeof p.qty !== 'number') p.qty = 0;
            if (p.qty < q) {
              let errEl = $('modalError');
              if (!errEl) {
                errEl = document.createElement('div');
                errEl.id = 'modalError';
                errEl.className = 'error-text';
                errEl.style.marginTop = '10px';
                qtyEl.parentElement.insertAdjacentElement('afterend', errEl);
              }
              errEl.textContent = `Not enough stock. You only have ${p.qty}.`;
              const modal = qtyEl.closest('.modal');
              if (modal) {
                modal.style.animation = 'shake 0.3s ease';
                setTimeout(() => { modal.style.animation = ''; }, 300);
              }
              return;
            }
            let errEl = $('modalError');
            if (errEl) errEl.textContent = '';
            doSell(modalContext.productId, q, modalContext.paymentMethod);
          } else {
            doAddStock(modalContext.productId, q);
          }
          hideModal();
        } finally {
          _modalConfirmLock = false;
          // Re-disable for sell mode if no payment chosen (guards if modal stays open)
          if (modalContext && modalContext.mode === 'sell' && !modalContext.paymentMethod) {
            modalConfirm.disabled = true;
          } else {
            modalConfirm.disabled = false;
          }
        }
      });
    }
  }

  function addActivityLog(action, details) {
    const user = currentUser ? (currentUser.email || 'User') : 'Anon';
    const entry = { id: uid(), ts: Date.now(), action: action, details: details, user: user };
    if (!state.logs) state.logs = [];
    state.logs.unshift(entry);
    if (state.logs.length > 200) state.logs = state.logs.slice(0, 200);
    saveState();
  }

  // FIX 4: Use DOM methods only — no innerHTML with user-controlled data.
  function renderActivityLog() {
    try {
    const container = $('activityLogArea');
    if (!container) return;
    while (container.firstChild) container.removeChild(container.firstChild);

    const heading = document.createElement('div');
    heading.style.cssText = 'font-weight:600;margin-bottom:8px;margin-top:24px;color:var(--text-primary);';
    heading.textContent = 'Activity History (Audit Log)';
    container.appendChild(heading);

    const sub = document.createElement('div');
    sub.className = 'small';
    sub.style.cssText = 'margin-bottom:12px;color:var(--text-secondary);';
    sub.textContent = 'Review recent actions. Click to view full log.';
    container.appendChild(sub);

    const listEl = document.createElement('div');
    listEl.id = 'activityLogList';
    listEl.style.cssText = 'display:flex;flex-direction:column;gap:0;max-height:300px;overflow-y:auto;border:1px solid var(--border-glass);padding:0;border-radius:var(--radius);background:var(--card-glass);';
    container.appendChild(listEl);

    const logs = (state.logs || []).slice(0, 5);
    if (logs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'small';
      empty.style.cssText = 'color:var(--text-muted);text-align:center;padding:20px;';
      empty.textContent = 'No activity recorded yet.';
      listEl.appendChild(empty);
      setupActivityLogClick();
      return;
    }
    logs.forEach(logEntry => {
      const row = document.createElement('div');
      row.style.cssText = 'padding:12px;background:var(--card-glass);border-bottom:1px solid var(--border-glass);font-size:13px;cursor:pointer;transition:background 0.2s;';

      const topRow = document.createElement('div');
      topRow.style.cssText = 'display:flex;justify-content:space-between;color:var(--text-muted);font-size:11px;margin-bottom:4px;';
      const tsSpan = document.createElement('span');
      tsSpan.textContent = formatDateTime(logEntry.ts);
      const userSpan = document.createElement('span');
      userSpan.style.cssText = 'max-width:140px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      userSpan.textContent = logEntry.user || '';
      topRow.appendChild(tsSpan);
      topRow.appendChild(userSpan);

      const botRow = document.createElement('div');
      botRow.style.cssText = 'display:flex;justify-content:space-between;margin-top:4px;';
      const actionSpan = document.createElement('span');
      actionSpan.style.fontWeight = '600';
      actionSpan.style.color = (logEntry.action === 'Delete' || logEntry.action === 'Undo') ? '#ef4444' : 'var(--text-primary)';
      actionSpan.textContent = logEntry.action || '';
      const detailSpan = document.createElement('span');
      detailSpan.style.cssText = 'color:var(--text-secondary);font-size:13px;max-width:200px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;';
      detailSpan.textContent = logEntry.details || '';
      botRow.appendChild(actionSpan);
      botRow.appendChild(detailSpan);

      row.appendChild(topRow);
      row.appendChild(botRow);
      listEl.appendChild(row);
    });
    setupActivityLogClick();
    } catch(e) { errlog('renderActivityLog', e); }
  }

  // FIX 5: Use DOM methods only — no innerHTML with user-controlled data.
  function openFullAuditLog() {
    const modal = $('fullAuditLogModal'), list = $('fullAuditLogList');
    if (!modal || !list) return;
    while (list.firstChild) list.removeChild(list.firstChild);
    list.style.border = 'none';
    list.style.background = 'transparent';

    const logs = state.logs || [];
    if (logs.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'small';
      empty.style.cssText = 'padding:40px;text-align:center;color:var(--text-muted)';
      empty.textContent = 'No activity recorded yet.';
      list.appendChild(empty);
    } else {
      logs.forEach(logEntry => {
        const row = document.createElement('div');
        row.className = 'full-log-row';

        const topRow = document.createElement('div');
        topRow.style.cssText = 'display:flex;justify-content:space-between;margin-bottom:4px;';
        const tsSpan = document.createElement('span');
        tsSpan.style.cssText = 'font-size:11px;color:var(--text-muted)';
        tsSpan.textContent = formatDateTime(logEntry.ts);
        const userSpan = document.createElement('span');
        userSpan.style.cssText = 'font-size:11px;color:var(--text-muted)';
        userSpan.textContent = logEntry.user || '';
        topRow.appendChild(tsSpan);
        topRow.appendChild(userSpan);

        const botRow = document.createElement('div');
        botRow.style.cssText = 'display:flex;justify-content:space-between;';
        const actionSpan = document.createElement('span');
        actionSpan.style.fontWeight = '700';
        actionSpan.style.color = (logEntry.action === 'Delete' || logEntry.action === 'Undo') ? '#ef4444' : 'var(--text-primary)';
        actionSpan.textContent = logEntry.action || '';
        const detailSpan = document.createElement('span');
        detailSpan.style.cssText = 'color:var(--text-secondary);font-size:13px';
        detailSpan.textContent = logEntry.details || '';
        botRow.appendChild(actionSpan);
        botRow.appendChild(detailSpan);

        row.appendChild(topRow);
        row.appendChild(botRow);
        list.appendChild(row);
      });
    }
    modal.style.display = 'flex';
  }

  function closeFullAuditLog() {
    const modal = $('fullAuditLogModal');
    if (!modal || modal.style.display === 'none') return;
    // slideDown animation defined in styless.css via .full-screen-modal.closing
    modal.classList.add('closing');
    setTimeout(() => {
      modal.style.display = 'none';
      modal.classList.remove('closing');
    }, 230);
  }

  function exportAuditLog() {
    const rows = [['Timestamp','User','Action','Details']];
    (state.logs || []).forEach(log => {
      rows.push([new Date(log.ts).toISOString(), log.user, log.action, log.details]);
    });
    generateCsv(rows, 'audit_log');
    toast('Audit log exported');
  }

  function initAuditLogHandlers() {
    const closeAuditBtn = $('closeAuditModalBtn');
    if (closeAuditBtn) closeAuditBtn.addEventListener('click', closeFullAuditLog);
    const exportAuditBtn = $('exportAuditLogBtn');
    if (exportAuditBtn) exportAuditBtn.addEventListener('click', exportAuditLog);
  }

  // Queue first, then apply the optimistic UI mutation. IndexedDB is the
  // durable offline boundary; never show success for a mutation that was not
  // accepted into the account-scoped queue.
  async function enqueueRequiredAction(action, label) {
    if (!window.qsdb || typeof window.qsdb.addPendingChange !== 'function') {
      throw new Error('Offline action queue is unavailable.');
    }
    const queuedId = await window.qsdb.addPendingChange(action);
    if (queuedId == null) throw new Error('Offline action could not be saved.');
    return queuedId;
  }

  async function doAddStock(productId, qty) {
    const p = state.products.find(x => x.id === productId);
    if (!p) return;
    const amount = Number(qty);
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      toast('Enter a valid restock quantity.', 'error');
      return;
    }

    const change = {
      type: 'addStock',
      item: { productId: productId, qty: amount, requestId: noteUid() }
    };
    try {
      await enqueueRequiredAction(change, 'Restock');
    } catch (e) {
      errlog('restock queue failed', e);
      toast('Restock was not saved. Please try again.', 'error');
      return;
    }

    p.qty = (typeof p.qty === 'number' ? p.qty : 0) + amount;
    state.changes.push({ type: 'add', productId, qty: amount, ts: Date.now() });
    addActivityLog('Restock', `Added ${amount} to ${p.name}`);
    renderInventory(); renderProducts(); renderDashboard();
    toast(`Added ${amount} to ${p.name}`);
    _scheduleLocalPersist();
    saveState().catch(e => errlog('restock sync', e));
  }

  async function doSell(productId, qty, paymentMethod) {
    const p = state.products.find(x => x.id === productId);
    if (!p) return;
    const amount = Number(qty);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > Number(p.qty || 0)) {
      toast('Enter a valid sale quantity.', 'error');
      return;
    }

    const newSale = {
      productId,
      qty: amount,
      price: window.n(p.price),
      cost: window.n(p.cost),
      ts: Date.now(),
      id: uid(),
      productName: p.name || null,
      barcode: p.barcode || null,
      category: p.category || null,
      paymentMethod: paymentMethod || null
    };

    try {
      await enqueueRequiredAction({
        type: 'addSale',
        item: Object.assign({}, newSale, { requestId: noteUid() })
      }, 'Sale');
    } catch (e) {
      errlog('sell queue failed', e);
      toast('Sale was not saved. Please try again.', 'error');
      return;
    }

    p.qty = Number(p.qty || 0) - amount;
    state.sales.push(newSale);
    state.changes.push({ type: 'sell', productId, qty: amount, ts: newSale.ts });
    addActivityLog('Sale', `Sold ${amount} x ${p.name} (${fmt(newSale.price * amount)})`);
    renderInventory(); renderProducts(); renderDashboard();
    toast(`Sold ${amount} × ${p.name}`);
    _scheduleLocalPersist();
    saveState().catch(e => errlog('sell sync', e));
  }

  async function undoLastFor(productId) {
    for (let i = state.changes.length - 1; i >= 0; i--) {
      const ch = state.changes[i];
      if (ch.productId !== productId) continue;

      if (ch.type === 'add') {
        const p = state.products.find(x => x.id === productId);
        if (!p) return;
        try {
          await enqueueRequiredAction({
            type: 'adjustStock',
            item: { productId: productId, qty: -ch.qty, requestId: noteUid() }
          }, 'Undo restock');
        } catch (e) {
          errlog('undo restock queue failed', e);
          toast('Restock could not be undone because the change was not saved.', 'error');
          return;
        }
        p.qty = (typeof p.qty === 'number' ? Math.max(0, p.qty - ch.qty) : 0);
        addActivityLog('Undo', `Reverted Restock of ${ch.qty} ${p.name}`);
        state.changes.splice(i, 1);
        renderInventory(); renderProducts(); renderDashboard();
        toast(`Reverted add of ${ch.qty}`);
        saveState().catch(e => errlog('undo sync', e));
        return;
      }

      if (ch.type === 'sell') {
        let saleIndex = -1;
        for (let j = state.sales.length - 1; j >= 0; j--) {
          const sale = state.sales[j];
          if (sale.productId === productId && sale.qty === ch.qty && Math.abs(sale.ts - ch.ts) < 120000) {
            saleIndex = j;
            break;
          }
        }
        if (saleIndex < 0) {
          toast('Could not find exact sale to revert.', 'error');
          return;
        }
        const saleToRemove = state.sales[saleIndex];
        try {
          await enqueueRequiredAction({
            type: 'removeSale',
            item: Object.assign({}, saleToRemove, { requestId: noteUid() })
          }, 'Undo sale');
        } catch (e) {
          errlog('undo sale queue failed', e);
          toast('Sale could not be undone because the change was not saved.', 'error');
          return;
        }
        state.sales.splice(saleIndex, 1);
        const p = state.products.find(x => x.id === productId);
        if (p) {
          p.qty = (typeof p.qty === 'number' ? p.qty + ch.qty : ch.qty);
          addActivityLog('Undo', `Reverted Sale of ${ch.qty} ${p.name}`);
        }
        state.changes.splice(i, 1);
        renderInventory(); renderProducts(); renderDashboard();
        toast(`Reverted sale of ${ch.qty}`);
        saveState().catch(e => errlog('undo sync', e));
        return;
      }
    }
    toast('No recent changes to undo for this product', 'error');
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // §8  INVENTORY — FORMS — imageUpload, clearAddForm, validateProduct,
  //                         initAddProductHandler, renderInventory, CSV import
  // ═══════════════════════════════════════════════════════════════════════════
  function clearInvImage() {
    if (window.__QS_INVENTORY) { /* clearInvImage handled in inventory.js */ }
  }

  function clearInvImage2() {
    if (window.__QS_INVENTORY) { /* clearInvImage2 handled in inventory.js */ }
  }

  function initImageUploadHandler() {
    // Moved to inventory.js — called via initAll()
  }

  function clearAddForm() {
    if (window.__QS_INVENTORY) window.__QS_INVENTORY.clearAddForm();
  }

  function populateCategoryDropdown() {
    if (window.__QS_INVENTORY) window.__QS_INVENTORY.populateCategoryDropdown();
  }

  function validateProduct(name, price, cost, qty, barcode, currentId = null) {
    // Moved to inventory.js
  }

  function initAddProductHandler() {
    // Moved to inventory.js — called via initAll()
  }

  function renderInventory() {
    if (window.__QS_INVENTORY) window.__QS_INVENTORY.renderInventory();
  }

  function initInventoryListHandlers() {
    // Moved to inventory.js — called via initAll()
  }

  function openEditProduct(id) {
    if (window.__QS_INVENTORY) window.__QS_INVENTORY.openEditProduct(id);
  }

  async function removeProduct(id) {
    // Moved to inventory.js
  }



  // ── CSV BULK IMPORT ──────────────────────────────────────────────────────
  function parseCsvRow(row) {
    // Moved to inventory.js
  }

  function parseCsv(text) {
    // Moved to inventory.js
  }

  function downloadCsvTemplate() {
    // Moved to inventory.js
  }

  function showCsvImportModal() {
    // Moved to inventory.js
  }

  function initCsvImportHandler() {
    // Moved to inventory.js — called via initAll()
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §10  DASHBOARD
  // ═══════════════════════════════════════════════════════════════════════════
  function renderDashboard() {
    try {
    const dashRevenueEl = $('dashRevenue'), dashProfitEl = $('dashProfit'), dashTopEl = $('dashTop');
    const now   = Date.now();
    const today = startOfDay(now);
    const yesterday = today - 86400000;

    const salesToday = (state.sales || []).filter(s => s.ts >= today);
    const salesYest  = (state.sales || []).filter(s => s.ts >= yesterday && s.ts < today);

    const revenue  = salesToday.reduce((a,s)=>a+(window.n(s.price)*window.n(s.qty)),0);
    const revYest  = salesYest.reduce((a,s)=>a+(window.n(s.price)*window.n(s.qty)),0);
    const cost     = salesToday.reduce((a,s)=>a+(window.n(s.cost)*window.n(s.qty)),0);
    const profit   = revenue - cost;
    const profYest = salesYest.reduce((a,s)=>a+(window.n(s.price)-window.n(s.cost))*window.n(s.qty),0);

    function trendBadge(cur, prev) {
      if (!prev) return '';
      const pct = ((cur - prev) / prev * 100).toFixed(0);
      const up  = cur >= prev;
      return '<span style="font-size:10px;font-weight:700;color:' + (up ? 'var(--money-text)' : 'var(--danger)') + ';margin-left:4px;">' + (up ? '▲' : '▼') + Math.abs(pct) + '%</span>';
    }

    function animateDashVal(el, text, cardEl) {
      if (!el) return;
      el.innerHTML = '';
      const span = document.createElement('span');
      span.className = 'dash-val-animating';
      span.textContent = text;
      el.appendChild(span);
      if (cardEl) {
        cardEl.classList.remove('dash-card-flash');
        void cardEl.offsetWidth; // reflow to restart animation
        cardEl.classList.add('dash-card-flash');
        setTimeout(function () { cardEl.classList.remove('dash-card-flash'); }, 600);
      }
    }

    if (dashRevenueEl) {
      const cardEl = dashRevenueEl.closest('.dash-card');
      animateDashVal(dashRevenueEl, fmt(revenue), cardEl);
      dashRevenueEl.insertAdjacentHTML('beforeend', trendBadge(revenue, revYest));
    }
    if (dashProfitEl) {
      const cardEl = dashProfitEl.closest('.dash-card');
      animateDashVal(dashProfitEl, fmt(profit), cardEl);
      dashProfitEl.insertAdjacentHTML('beforeend', trendBadge(profit, profYest));
    }

    const overallByProd = {};
    (state.sales||[]).forEach(s => overallByProd[s.productId] = (overallByProd[s.productId]||0)+s.qty);
    const overallArr = Object.entries(overallByProd).sort((a,b)=>b[1]-a[1]);
    let topName = '—';
    if (overallArr.length > 0 && overallArr[0]) {
      const topId = overallArr[0][0];
      const topProd = state.products.find(p => p.id === topId);
      topName = topProd ? topProd.name : 'N/A';
    }
    if (dashTopEl) dashTopEl.textContent = topName;

    // Sub-labels: update dash-small with live context
    const cards = document.querySelectorAll('.dash-card');
    if (cards[0]) cards[0].querySelector('.dash-small').textContent = 'Revenue · ' + salesToday.length + ' sales';
    if (cards[1]) cards[1].querySelector('.dash-small').textContent = 'Profit · ' + (state.products||[]).length + ' products';
    if (cards[2]) cards[2].querySelector('.dash-small').textContent = 'All-time bestseller';
    } catch(e) { errlog('renderDashboard', e); }
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §11  NOTES
  // ═══════════════════════════════════════════════════════════════════════════
  function renderNotes() {
    try {
    const notesListEl = $('notesList');
    if (!notesListEl) return;
    notesListEl.innerHTML = '';
    const notes = (state.notes || []).slice().sort((a,b)=>b.ts - a.ts);
    if (!notes.length) {
      const no = document.createElement('div');
      no.className = 'small';
      // Empty state — points to the composer below, not "above"
      no.innerHTML = '<div style="font-size:36px;margin-bottom:12px;">📓</div>' +
        '<div style="font-weight:700;font-size:14px;color:var(--text-primary);margin-bottom:6px;">No notes yet</div>' +
        '<div>Tap the compose bar below to write your first note.</div>';
      notesListEl.appendChild(no);
      return;
    }
    for (const note of notes) {
      const item = document.createElement('div');
      // Preserve is-editing highlight if this note is currently being edited
      item.className = 'note-item' + (editingNoteId === note.id ? ' is-editing' : '');
      item.dataset.noteId = note.id;
      if (note.syncConflict) {
        const conflict = document.createElement('div');
        conflict.className = 'small';
        conflict.style.color = 'var(--danger)';
        conflict.textContent = 'Changed on another device — refresh before editing';
        item.appendChild(conflict);
      }

      if (note.title) {
        const t = document.createElement('div');
        t.className = 'note-item-title';
        t.textContent = note.title;
        item.appendChild(t);
      }

      const c = document.createElement('div');
      c.className = 'note-item-content';
      c.textContent = note.content;
      item.appendChild(c);

      // Footer: timestamp left, icon buttons right
      const footer = document.createElement('div');
      footer.className = 'note-item-footer';

      const meta = document.createElement('div');
      meta.className = 'note-meta';
      meta.textContent = formatDateTime(note.ts);
      footer.appendChild(meta);

      const acts = document.createElement('div');
      acts.className = 'note-item-actions';

      const edit = document.createElement('button');
      edit.className = 'note-icon-btn edit';
      edit.setAttribute('aria-label', 'Edit note');
      edit.dataset.editNote = note.id;
      edit.textContent = '✏️';

      const del = document.createElement('button');
      del.className = 'note-icon-btn delete';
      del.setAttribute('aria-label', 'Delete note');
      del.dataset.deleteNote = note.id;
      del.textContent = '🗑️';

      acts.appendChild(edit);
      acts.appendChild(del);
      footer.appendChild(acts);
      item.appendChild(footer);
      notesListEl.appendChild(item);
    }
    } catch(e) { errlog('renderNotes', e); const el=$('notesList'); if(el){el.innerHTML='';const d=document.createElement('div');d.className='small';d.style.padding='14px';d.textContent='Display error — pull to refresh.';el.appendChild(d);} }
  }

  function initNotesHandlers() {
    // Notes IDs used in the DOM:
    //   noteTitle       → title text 
    //   noteContent → content textarea  (DOM id; NOT "noteContent")
    //   noteSaveBtn     → save / update button
    //   noteCancelBtn   → cancel edit button
    // All references below use noteContent to match the DOM.

    const notesListEl = $('notesList');
    if (notesListEl) {
      notesListEl.addEventListener('click', async function(e) {
        const editBtn = e.target.closest('[data-edit-note]');
        if (editBtn) {
          const id = editBtn.dataset.editNote;
          const note = state.notes.find(n=>n.id===id);
          if (!note) return;
          if (note.syncConflict) {
            toast('This note changed on another device. Refresh it before editing again.', 'warning');
            return;
          }
          editingNoteExpectedUpdatedAt = note.serverUpdatedAt != null
            ? Number(note.serverUpdatedAt) : (note.updatedAt != null ? Number(note.updatedAt) : null);
          const noteTitle = $('noteTitleInput');
          const noteContent = $('noteContentInput');  // FIX: was 'noteContent', DOM id is noteContent
          const noteSaveBtn = $('noteSaveBtn');
          if (noteTitle) noteTitle.value = note.title || '';
          if (noteContent) noteContent.value = note.content || '';
          editingNoteId = note.id;
          if (noteSaveBtn) noteSaveBtn.textContent = 'Update Note';
          // Composer is fixed at the bottom — no scroll needed.
          // Focus is handled by _openComposer() in the UI listener below.
          return;
        }
        const delBtn = e.target.closest('[data-delete-note]');
        if (delBtn) {
          const confirmed = await showConfirm({
            title: 'Delete Note?',
            message: 'Are you sure you want to delete this note?',
            okText: 'Delete',
            okDanger: true
          });
          if (!confirmed) return;
          const noteId = delBtn.dataset.deleteNote;
          const noteSnapshot = state.notes.find(n => String(n.id) === String(noteId));
          if (!noteSnapshot) return;
          const expectedUpdatedAt = noteSnapshot.serverUpdatedAt != null
            ? noteSnapshot.serverUpdatedAt : noteSnapshot.updatedAt;
          state.notes = state.notes.filter(n => n.id !== noteId);
          renderNotes();
          toast('Note deleted');
          if (window.qsdb && window.qsdb.addPendingChange) {
            window.qsdb.addPendingChange({
              type: 'removeNote',
              item: {
                id: noteId,
                expectedUpdatedAt: expectedUpdatedAt != null ? Number(expectedUpdatedAt) : null,
                requestId: noteUid()
              }
            }).catch(e => errlog('note delete queue failed', e));
          }
          saveState();
        }
      });
    }

    // Double-save guard: a lock flag prevents re-entry during the async save.
    // The listener is added ONCE at startup (not inside renderNotes), so
    // there is no accumulation of duplicate handlers across re-renders.
    let _noteSaving = false;
    const noteSaveBtn = $('noteSaveBtn');
    if (noteSaveBtn) {
      noteSaveBtn.addEventListener('click', async function () {
        if (_noteSaving) return; // debounce guard

        // FIX: resolve to the correct DOM id 'noteContent'
        const noteTitle = $('noteTitleInput');
        const noteContent = $('noteContentInput');  // FIX: was 'noteContent'

        const title = (noteTitle ? noteTitle.value : '').trim();
        // FIX: guard against null ref — content is empty string when element missing
        const content = (noteContent ? noteContent.value : '').trim();

        if (!content) { toast('Please write something in the note', 'error'); return; }

        _noteSaving = true;
        const originalBtnText = noteSaveBtn.textContent;
        noteSaveBtn.disabled = true;
        noteSaveBtn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:6px"><span style="width:12px;height:12px;border:2px solid rgba(255,255,255,0.3);border-top-color:#fff;border-radius:50%;animation:spin 0.6s linear infinite;display:inline-block"></span> Saving…</span>';
        try {
          // ── OPTIMISTIC: mutate state, clear form, render immediately ──
          // Capture editingNoteId BEFORE clearing it.
          // Previously editingNoteId was set to null before the savedNote
          // lookup below, so edited notes were never found and the wrong
          // note (the last one) was queued to IndexedDB.
          const editedNoteId = editingNoteId;
          const expectedUpdatedAt = editedNoteId ? editingNoteExpectedUpdatedAt : null;
          if (editingNoteId) {
            const note = state.notes.find(n=>n.id===editingNoteId);
            if (note) {
              note.title = title; note.content = content; note.ts = Date.now();
              note.syncConflict = false;
            }
            editingNoteId = null;
            editingNoteExpectedUpdatedAt = null;
            noteSaveBtn.textContent = 'Save Note';
          } else {
            state.notes.push({ id: noteUid(), title, content, ts: Date.now(), updatedAt: null, serverUpdatedAt: null });
          }
          if (noteTitle) noteTitle.value = '';
          if (noteContent) noteContent.value = '';
          renderNotes(); // instant UI update — don't wait for network
          toast(originalBtnText === 'Update Note' ? '✓ Note updated' : '✓ Note saved');
          // ── BACKGROUND SYNC ──
          // Queue to IndexedDB first — works online AND offline.
          // On reconnect, indexeddb_sync will push to Supabase automatically.
          // Use editedNoteId (captured above) not editingNoteId (now null).
          const savedNote = editedNoteId
            ? state.notes.find(n => n.id === editedNoteId)
            : state.notes[state.notes.length - 1];
          if (savedNote && window.qsdb && window.qsdb.addPendingChange) {
            window.qsdb.addPendingChange({
              type: editedNoteId ? 'updateNote' : 'addNote',
              item: Object.assign({}, savedNote, {
                expectedUpdatedAt: expectedUpdatedAt != null ? Number(expectedUpdatedAt) : null,
                requestId: noteUid()
              })
            }).catch(e => errlog('note queue failed', e));
          }
          saveState().catch(e => { errlog('note sync error', e); toast('Sync failed — changes saved locally', 'error'); });
        } finally {
          _noteSaving = false;
          noteSaveBtn.disabled = false;
          noteSaveBtn.textContent = 'Save Note';
        }
      });
    }

    const noteCancelBtn = $('noteCancelBtn');
    if (noteCancelBtn) {
      noteCancelBtn.addEventListener('click', function () {
        const noteTitle = $('noteTitleInput');
        const noteContent = $('noteContentInput');  // FIX: was 'noteContent'
        const noteSaveBtn = $('noteSaveBtn');
        editingNoteId = null;
        editingNoteExpectedUpdatedAt = null;
        if (noteTitle) noteTitle.value = '';
        if (noteContent) noteContent.value = '';
        if (noteSaveBtn) noteSaveBtn.textContent = 'Save Note';
        // Collapse composer back to trigger bar and clear edit highlight
        _collapseComposer();
        _clearEditHighlight();
      });
    }

    // ── Composer expand / collapse ─────────────────────────────────────
    // The trigger bar expands into the full form. Cancel collapses it back.
    // These are purely UI — no data-path logic touched.
    var _composerOpen = false;

    function _openComposer() {
      var wrap    = document.getElementById('qs-composer-wrap');
      var trigger = document.getElementById('qs-composer-trigger');
      var form    = document.getElementById('qs-composer-form');
      if (!wrap) return;
      _composerOpen = true;
      wrap.classList.add('is-open');
      if (trigger) trigger.setAttribute('aria-expanded', 'true');
      if (form)    form.setAttribute('aria-hidden', 'false');
      // Focus the textarea after the grid-row animation (280 ms)
      setTimeout(function () {
        var ta = $('noteContentInput');
        if (ta) ta.focus();
      }, 290);
    }

    function _collapseComposer() {
      var wrap    = document.getElementById('qs-composer-wrap');
      var trigger = document.getElementById('qs-composer-trigger');
      var form    = document.getElementById('qs-composer-form');
      if (!wrap) return;
      _composerOpen = false;
      wrap.classList.remove('is-open');
      if (trigger) trigger.setAttribute('aria-expanded', 'false');
      if (form)    form.setAttribute('aria-hidden', 'true');
      // Reset char counter
      var counter = $('qs-char-count');
      if (counter) { counter.textContent = '0 / 500'; counter.className = 'qs-char-count'; }
    }

    // ── Edit highlight helpers ─────────────────────────────────────────
    function _clearEditHighlight() {
      document.querySelectorAll('.note-item.is-editing').forEach(function (el) {
        el.classList.remove('is-editing');
      });
    }

    // Wire trigger bar
    var composerTrigger = document.getElementById('qs-composer-trigger');
    if (composerTrigger) {
      composerTrigger.addEventListener('click', _openComposer);
      composerTrigger.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); _openComposer(); }
      });
    }

    // After save, collapse composer and clear highlight — hook into the
    // existing noteSaveBtn without replacing its listener (which is already
    // added above). We use a second listener that fires after the first.
    var _noteSaveBtnForComposer = $('noteSaveBtn');
    if (_noteSaveBtnForComposer) {
      _noteSaveBtnForComposer.addEventListener('click', function () {
        // Only act after save completes (the existing listener runs first).
        // A short delay lets the save listener finish before we collapse.
        setTimeout(function () {
          if (!editingNoteId) {   // save cleared editingNoteId → success
            _collapseComposer();
            _clearEditHighlight();
          }
        }, 80);
      });
    }

    // When edit is triggered from a note card, open the composer
    // and highlight the source card. We listen at the list level (already
    // done above for data logic) — add a second delegated listener here
    // for UI only.
    var _notesListForComposer = $('notesList');
    if (_notesListForComposer) {
      _notesListForComposer.addEventListener('click', function (e) {
        var editBtn = e.target.closest('[data-edit-note]');
        if (editBtn) {
          var id = editBtn.dataset.editNote;
          _clearEditHighlight();
          var card = _notesListForComposer.querySelector('[data-note-id="' + id + '"]');
          if (card) card.classList.add('is-editing');
          _openComposer();
        }
      });
    }

    // ── Live character counter ─────────────────────────────────────────
    var _noteContentForCounter = $('noteContentInput');
    if (_noteContentForCounter) {
      _noteContentForCounter.addEventListener('input', function () {
        var len     = this.value.length;
        var counter = $('qs-char-count');
        if (!counter) return;
        counter.textContent = len + ' / 500';
        counter.className   = 'qs-char-count' +
          (len >= 480 ? ' danger' : len >= 400 ? ' warn' : '');
      });
    }
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §12  SETTINGS & DEMO — initDemoAndSettingsHandlers, renderCategoryEditor,
  //                        renderSettingsPanel
  // ═══════════════════════════════════════════════════════════════════════════
  function initDemoAndSettingsHandlers() {
    // ── Force sync button ──────────────────────────────────────────
    const btnSyncNow = $('btnSyncNow');
    if (btnSyncNow) {
      btnSyncNow.addEventListener('click', async function () {
        if (!currentUser) { toast('Please log in first', 'error'); return; }
        btnSyncNow.disabled = true;
        btnSyncNow.textContent = '⏳ Syncing…';
        try {
          // Sync only queued changes. Re-enqueuing every local product here would
          // turn a manual sync into a full-catalog write even when nothing changed.
          // syncCloudData owns the single push + pull pass.
          const syncResult = await syncCloudData(currentUser, { force: true, suppressToast: true });
          const pushResult = syncResult && syncResult.pendingResult;
          const pushOk = !pushResult || pushResult.ok !== false;
          const pullOk = !syncResult || syncResult.pullOk !== false;
          if (pushOk && pullOk) {
            if (pushResult && pushResult.unassignedPending) {
              toast('Sync complete — catalog is live. ' + pushResult.unassignedPending +
                ' older unassigned change(s) were preserved safely.', 'info', 5000);
            } else {
              toast('Sync complete — catalog is now live', 'success');
            }
          } else {
            const reasons = [];
            if (pushResult && pushResult.failedBatches && pushResult.failedBatches.length) reasons.push(pushResult.failedBatches.join(', '));
            if (pushResult && pushResult.unassignedPending) {
              reasons.push(pushResult.unassignedPending + ' older pending change(s) could not be safely assigned to this account');
            }
            if (pushResult && pushResult.fatalError) reasons.push(pushResult.fatalError);
            if (syncResult && syncResult.error && !pushResult?.failedBatches?.length) reasons.push(syncResult.error);
            toast('Sync incomplete' + (reasons.length ? ' — ' + reasons.join('; ') : ' — some data may not be up to date'), 'error');
          }
        } catch(e) {
          toast('Sync failed: ' + (e.message || 'check connection'), 'error');
        } finally {
          btnSyncNow.disabled = false;
          btnSyncNow.textContent = '☁️ Sync Now';
        }
      });
    }

    const btnLoadDemo = $('btnLoadDemo');
    if (btnLoadDemo) {
      btnLoadDemo.addEventListener('click', async function () {
        const confirmed = await showConfirm({
          title: 'Load Demo Products?',
          message: 'This will add 4 demo products to your inventory. You can delete them later.',
          okText: 'Load Demo',
          okDanger: false
        });
        if (!confirmed) return;
        const demoProducts = [
          { id: uid(), name: 'Rice (5kg)', price: 2000, cost: 1500, qty: 34, category: 'Groceries', icon: '🍚', barcode: '123456789012' },
          { id: uid(), name: 'Bottled Water', price: 150, cost: 70, qty: 80, category: 'Drinks', icon: '💧', barcode: '234567890123' },
          { id: uid(), name: 'T-Shirt', price: 1200, cost: 600, qty: 50, category: 'Clothing', icon: '👕', barcode: '345678901234' },
          { id: uid(), name: 'Indomie', price: 200, cost: 60, qty: 120, category: 'Snacks', icon: '🍜', barcode: null }
        ];
        for (const p of demoProducts) {
          if (!p.barcode || !state.products.find(prod => prod.barcode === p.barcode)) {
            state.products.push(p);
            if (window.qsdb && window.qsdb.addPendingChange) await window.qsdb.addPendingChange({ type: 'addProduct', item: p });
          }
        }
        DEFAULT_CATEGORIES.forEach(cat => { if (!state.categories.includes(cat)) state.categories.push(cat); });
        addActivityLog('Demo', 'Loaded demo products');
        await saveState();
        renderInventory(); renderProducts(); renderDashboard(); renderChips(); renderCategoryEditor();
        toast('Demo loaded');
      });
    }
    const btnClearStore = $('btnClearStore');
    if (btnClearStore) {
      btnClearStore.addEventListener('click', async function () {
        const confirmed = await showConfirm({
          title: 'Clear Store?',
          message: 'This will delete all products, sales, and notes permanently. This action cannot be undone.',
          okText: 'Clear Store',
          okDanger: true
        });
        if (!confirmed) return;
        if (window.qsdb && window.qsdb.addPendingChange) {
          for (const p of state.products) await window.qsdb.addPendingChange({ type: 'removeProduct', item: p });
          for (const s of state.sales) await window.qsdb.addPendingChange({ type: 'removeSale', item: s });
        }
        state.products = []; state.sales = []; state.changes = []; state.notes = [];
        state.categories = [...DEFAULT_CATEGORIES];
        addActivityLog('Reset', 'Store data cleared manually');
        await saveState();
        renderInventory(); renderProducts(); renderDashboard(); renderChips(); renderNotes(); renderCategoryEditor();
        toast('Store cleared');
      });
    }
  }

  function renderCategoryEditor() {
    try {
    const listEl = $('qs-cat-list');
    const addBtn = $('addCategoryBtn');
    if (!listEl) return;

    listEl.innerHTML = '';

    const cats = state.categories.filter(c => c.toLowerCase() !== 'others');

    if (cats.length === 0) {
      listEl.innerHTML = `<div style="padding:14px 16px;font-size:13px;color:var(--text-muted);">No custom categories yet. Add one below.</div>`;
    }

    cats.forEach(cat => {
      const row = document.createElement('div');
      row.className = 'qs-cat-row';
      row.dataset.cat = cat;
      row.innerHTML = `
        <span class="qs-cat-dot"></span>
        <span class="qs-cat-name">${escapeHtml(cat)}</span>
        <button class="qs-cat-icon-btn qs-cat-edit-trigger" title="Rename" aria-label="Rename ${escapeHtml(cat)}">✏️</button>
        <button class="qs-cat-icon-btn danger qs-cat-delete-btn" title="Delete" aria-label="Delete ${escapeHtml(cat)}" data-name="${escapeHtml(cat)}">🗑</button>
      `;

      // Inline rename on pencil click
      row.querySelector('.qs-cat-edit-trigger').addEventListener('click', function () {
        const nameSpan = row.querySelector('.qs-cat-name');
        const currentName = row.dataset.cat;
        row.innerHTML = `
          <span class="qs-cat-dot" style="background:#f59e0b;"></span>
          <input class="qs-cat-edit-input" value="${escapeHtml(currentName)}" maxlength="40" aria-label="Rename ${escapeHtml(currentName)}" />
          <button class="qs-cat-save-btn qs-cat-save-trigger">Save</button>
          <button class="qs-cat-cancel-btn qs-cat-cancel-trigger">Cancel</button>
        `;
        const inp = row.querySelector('.qs-cat-edit-input');
        inp.focus();
        inp.select();

        // Save
        async function doSave() {
          const newName = inp.value.trim();
          const oldName = currentName;
          if (!newName) { toast('Name cannot be empty', 'error'); inp.focus(); return; }
          if (newName.toLowerCase() === oldName.toLowerCase()) {
            renderCategoryEditor(); return;
          }
          if (state.categories.find(c => c.toLowerCase() === newName.toLowerCase())) {
            toast('That name already exists', 'error'); inp.focus(); return;
          }
          if (newName.toLowerCase() === 'others') {
            toast('Cannot rename to "Others"', 'error'); inp.focus(); return;
          }
          const idx = state.categories.findIndex(c => c.toLowerCase() === oldName.toLowerCase());
          if (idx > -1) state.categories[idx] = newName;
          state.products.forEach(p => { if (p.category === oldName) p.category = newName; });
          // FIX 7: Sync rename to Supabase — without this, syncCloudData resurrects the old name.
          if (currentUser && getClient() && navigator.onLine) {
            try {
              const supabase = getClient();
              // Rename the categories row
              await supabase.from('categories').update({ name: newName })
                .eq('user_id', currentUser.id).eq('name', oldName);
              // Re-categorise matching products
              await supabase.from('products').update({ category: newName })
                .eq('user_id', currentUser.id).eq('category', oldName);
            } catch(e) { errlog('category rename cloud sync', e); }
          }
          await saveState();
          toast('Category renamed ✓');
          renderCategoryEditor(); renderChips(); renderProducts(); renderInventory();
        }

        row.querySelector('.qs-cat-save-trigger').addEventListener('click', doSave);
        row.querySelector('.qs-cat-cancel-trigger').addEventListener('click', () => renderCategoryEditor());
        inp.addEventListener('keydown', e => {
          if (e.key === 'Enter') doSave();
          if (e.key === 'Escape') renderCategoryEditor();
        });
      });

      // Delete
      row.querySelector('.qs-cat-delete-btn').addEventListener('click', async function () {
        const name = this.dataset.name;
        const confirmed = await showConfirm({
          title: `Delete "${name}"?`,
          message: `Products in "${name}" will move to "Others". This cannot be undone.`,
          okText: 'Delete',
          okDanger: true
        });
        if (!confirmed) return;
        state.categories = state.categories.filter(c => c.toLowerCase() !== name.toLowerCase());
        state.products.forEach(p => { if (p.category === name) p.category = 'Others'; });
        // FIX 8: Explicit Supabase delete — without this, syncCloudData resurrects the deleted category.
        if (currentUser && getClient() && navigator.onLine) {
          try {
            const supabase = getClient();
            await supabase.from('categories').delete()
              .eq('user_id', currentUser.id).eq('name', name);
            // Move products to Others in Supabase too
            await supabase.from('products').update({ category: 'Others' })
              .eq('user_id', currentUser.id).eq('category', name);
          } catch(e) { errlog('category delete cloud sync', e); }
        }
        await saveState();
        toast('Category deleted');
        renderCategoryEditor(); renderChips(); renderProducts(); renderInventory();
      });

      listEl.appendChild(row);
    });

    // Add new
    if (addBtn) {
      addBtn.onclick = null;
      addBtn.addEventListener('click', handleAddCategory);
    }
    const newCatInput = $('newCategoryName');
    if (newCatInput) {
      newCatInput.onkeydown = null;
      newCatInput.addEventListener('keydown', e => { if (e.key === 'Enter') handleAddCategory(); });
    }

    renderActivityLog();
    } catch(e) { errlog('renderCategoryEditor', e); }
  }



  async function handleAddCategory() {
    const input = $('newCategoryName');
    const btn = $('addCategoryBtn');
    if (!input) return;
    const newName = input.value.trim().slice(0, 50); // enforce max 50 chars
    if (!newName) { toast('Please enter a category name', 'error'); return; }
    if (newName.length > 50) { toast('Category name too long (max 50 chars)', 'error'); return; }
    // Guard: prevent duplicate creation if user clicks while saveState is in-flight
    if (state.categories.find(c => c.toLowerCase() === newName.toLowerCase())) {
      toast('Category already exists', 'error'); return;
    }
    // Loading state — disable button and swap text so rapid double-clicks are safe
    if (btn) { btn.disabled = true; btn.textContent = 'Adding…'; }
    try {
      state.categories.push(newName);
      await saveState();
      toast('Category added');
      renderCategoryEditor();
      renderChips();
    } catch (e) {
      // Rollback optimistic push on failure
      state.categories = state.categories.filter(c => c !== newName);
      toast('Failed to save category', 'error');
    } finally {
      // Button is re-created by renderCategoryEditor() — no need to re-enable here
      // but guard in case render didn't run (error path)
      if (btn && btn.isConnected) { btn.disabled = false; btn.textContent = 'Add'; }
    }
  }


  // NOTE: handleRenameCategory and handleDeleteCategory were removed (FIX 12).
  // They were dead code — unreachable because renderCategoryEditor uses inline closures
  // instead. Their presence caused "unexpected token" lint errors and confused tooling.


  // ═══════════════════════════════════════════════════════════════════════════
  // §13  NAVIGATION — cleanupViewState, setActiveView, initNavigationHandlers
  // ═══════════════════════════════════════════════════════════════════════════
  function cleanupViewState() {
    // FIX 9: editingNoteId is intentionally NOT reset here. Resetting it on every tab
    // switch caused note edits to create a NEW note instead of updating the existing one
    // when the user navigated away and returned. It is only nulled after a confirmed save
    // (in noteSaveBtn handler) or an explicit Cancel click (in noteCancelBtn handler).
    modalContext = null;
    hideModal();
    hideAddForm();
    editingProductId = null;
    stopScanner();
    closeInventoryInsight();
    const headerSearch = $('headerSearchInput');
    if (headerSearch) headerSearch.value = '';
  }

  // Tab order matches DOM nav order — used to determine slide direction.
  function mergeVendorHistoryState(view) {
    const current = history.state;
    const next = current && typeof current === 'object' ? Object.assign({}, current) : {};
    next.qsView = view;
    next.qsVendorApp = true;
    return next;
  }

  const _TAB_ORDER = ['home', 'inventory', 'reports', 'notes', 'settings'];
  let _prevViewName = null;

  function setActiveView(view, resetScroll = false, fromHistory = false) {
    cleanupViewState();

    // ── Direction ─────────────────────────────────────────────────────
    // Compare the incoming tab's index against the outgoing one.
    // Higher index = navigating right → new panel enters from the right.
    // Lower index  = navigating left  → new panel enters from the left.
    // No previous view (first load) = use default panelEnter (up+scale).
    const prevIdx = _prevViewName !== null ? _TAB_ORDER.indexOf(_prevViewName) : -1;
    const nextIdx = _TAB_ORDER.indexOf(view);
    const dir = (prevIdx === -1 || nextIdx === -1) ? ''
              : nextIdx > prevIdx ? 'from-right' : 'from-left';

    // ── View persistence ───────────────────────────────────────────────
    // Persist the active view so a page refresh restores the same panel
    // instead of always landing on Home.
    try { sessionStorage.setItem('qs_active_view', view); } catch(_) {}

    // ── History stack for back-button interception ─────────────────────
    // Push a synthetic entry on every real navigation so the browser has
    // something to pop when the vendor presses the system back button.
    // The popstate handler intercepts the pop and routes within the app.
    if (prevIdx !== -1 && !fromHistory) {
      try { history.pushState(mergeVendorHistoryState(view), '', window.location.href); } catch(_) {}
    }

    _prevViewName = view;

    const navButtons = Array.from(document.querySelectorAll('.nav-btn'));
    const headerSearch = $('headerSearchInput'), chipsEl = $('chips');
    navButtons.forEach(b => {
      const isActive = b.dataset.view === view;
      b.classList.toggle('active', isActive);
      b.setAttribute('aria-pressed', isActive ? 'true':'false');
    });
    // ── Deactivate all panels ─────────────────────────────────────────
    // Strip active + direction classes from every panel in one pass.
    // The incoming panel is intentionally excluded here — it stays
    // display:none until we're ready to animate it in below.
    document.querySelectorAll('.panel').forEach(p => {
      p.classList.remove('active', 'panel-enter', 'from-right', 'from-left');
    });

    const panel = $(view + 'Panel');

    // ── Two-frame activation sequence ─────────────────────────────────
    // The browser batches classList mutations into one style recalc when
    // they happen synchronously. Splitting across two rAF calls forces the
    // engine to commit each class before computing the next one, so the
    // animation keyframe is in place before display:block fires.
    //
    //   Frame 1 — stamp the enter class (dir OR panel-enter) while the
    //             panel is still display:none. Zero paint cost.
    //   Frame 2 — add .active → display:block fires together with the
    //             already-committed enter class, so the correct animation
    //             plays from its very first painted frame. No flash.
    //
    // After the animation completes the enter class is removed. Because
    // .panel.active carries NO animation of its own (see styless.css),
    // that removal never triggers a repaint or re-animation. This is the
    // root fix for the flicker that persisted after previous attempts.
    if (panel) {
      const enterClass = dir || 'panel-enter';
      // Frame 1: stamp the enter class while still invisible
      requestAnimationFrame(function() {
        panel.classList.add(enterClass);

        // Frame 2: make visible — animation starts with correct keyframe
        requestAnimationFrame(function() {
          panel.classList.add('active');
          // Remove the enter class after the animation completes.
          // Safe: .panel.active alone has no animation so this removal
          // never triggers a re-render or flash.
          setTimeout(function() { panel.classList.remove(enterClass); }, 320);
        });
      });
    }

    const isHome = view === 'home', isInv = view === 'inventory';
    if (headerSearch) {
      headerSearch.style.display = (isHome || isInv) ? 'block' : 'none';
      headerSearch.value = '';
    }
    if (chipsEl) chipsEl.style.display = isHome ? 'flex' : 'none';
    if (view === 'reports') {
      renderReports();
      // Chart.js measures the canvas while the panel is display:none and gets
      // zero dimensions. Trigger a resize after both rAF frames have fired
      // so the chart measures the now-visible container correctly.
      requestAnimationFrame(function() {
        requestAnimationFrame(function() {
          if (reportChart) reportChart.resize();
        });
      });
    }
    if (view === 'settings') {
      renderSettingsPanel(); // renderCategoryEditor called inside renderSettingsPanel
      // FIX: removed inline settingsPanel.style.paddingBottom='100px' override —
      // padding is now owned by CSS via #settingsPanel { padding-bottom: 80px } token
    }
    if (view === 'home') { renderDashboard(); renderProducts(); }
    if (view === 'inventory') renderInventory();
    if (view === 'notes') renderNotes();
    if (resetScroll) setTimeout(()=> { try { window.scrollTo(0, 0); } catch(e){} }, 10);
  }

  function initNavigationHandlers() {
    const navButtons = Array.from(document.querySelectorAll('.nav-btn'));
    navButtons.forEach(btn => btn.addEventListener('click', function() { setActiveView(this.dataset.view, true); }));
    const btnSettings = $('btnSettings');
    if (btnSettings) btnSettings.addEventListener('click', function() { setActiveView('settings', true); });
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §14  REPORTS — createBuckets, aggregateSales, renderReportsChart,
  //                renderTop3Products, renderReports, initReportsHandlers, generateCsv
  // ═══════════════════════════════════════════════════════════════════════════
  function createBuckets(range) {
    const DAY = 24 * 60 * 60 * 1000, now = Date.now(), buckets = [];
    if (range === 'daily') {
      for (let i = 6; i >= 0; i--) {
        const start = startOfDay(now - i * DAY);
        buckets.push({ start, end: start + DAY, label: formatShortDate(start) });
      }
    } else if (range === 'weekly') {
      const weekEnd = startOfDay(now) + DAY, WEEK = 7 * DAY;
      for (let i = 3; i >= 0; i--) {
        const start = weekEnd - (i+1) * WEEK, end = weekEnd - i * WEEK;
        buckets.push({ start, end, label: `${formatShortDate(start)} - ${formatShortDate(end - 1)}` });
      }
    } else {
      const monthEnd = startOfDay(now) + DAY, MONTH = 30 * DAY;
      for (let i = 5; i >= 0; i--) {
        const start = monthEnd - (i+1) * MONTH, end = monthEnd - i * MONTH;
        buckets.push({ start, end, label: `${new Date(start).toLocaleString('default', { month: 'short', year: 'numeric' })}` });
      }
    }
    return buckets;
  }

  function getSalesInRange(start, end) { return (state.sales || []).filter(s => s.ts >= start && s.ts < end); }

  function aggregateSalesInRange(start, end) {
    const sales = getSalesInRange(start, end);
    const revenue = sales.reduce((a,s)=>a + ((window.n(s.price) || 0) * (window.n(s.qty) || 0)), 0);
    const profit = sales.reduce((a,s)=>a + ((window.n(s.price) - window.n(s.cost)) * (window.n(s.qty) || 0)), 0);
    return { units: sales.reduce((a,s)=>a + (window.n(s.qty) || 0), 0), revenue: revenue, profit: profit };
  }

  let currentReportRange = 'daily';
  let reportChart = null;

  function renderReportsChart(buckets) {
    try {
    const canvas = $('reportChart');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    
    if (reportChart) {
      reportChart.destroy();
      reportChart = null;
    }

    // FIX: Dynamic chart colours based on active theme
    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const tickColor   = isLight ? 'rgba(28, 27, 26, 0.65)' : 'rgba(255, 255, 255, 0.7)';
    const gridColor   = isLight ? 'rgba(0, 0, 0, 0.07)'    : 'rgba(255, 255, 255, 0.05)';
    const legendColor = isLight ? '#1c1b1a'                 : '#ffffff';

    const labels = buckets.map(b => b.label);
    const revenueData = buckets.map(b => aggregateSalesInRange(b.start, b.end).revenue);
    const profitData = buckets.map(b => aggregateSalesInRange(b.start, b.end).profit);

    const revenueGradient = ctx.createLinearGradient(0, 0, 0, 220);
    revenueGradient.addColorStop(0, 'rgba(16, 185, 129, 0.5)');
    revenueGradient.addColorStop(1, 'rgba(16, 185, 129, 0.0)');

    const profitGradient = ctx.createLinearGradient(0, 0, 0, 220);
    profitGradient.addColorStop(0, 'rgba(99, 102, 241, 0.5)');
    profitGradient.addColorStop(1, 'rgba(99, 102, 241, 0.0)');

    reportChart = new Chart(ctx, {
      type: 'line',
      data: {
        labels: labels,
        datasets: [
          {
            label: 'Revenue',
            data: revenueData,
            borderColor: 'rgba(16, 185, 129, 1)',
            backgroundColor: revenueGradient,
            borderWidth: 3,
            fill: true,
            tension: 0.4,
            pointRadius: 4,
            pointHoverRadius: 7,
            pointBackgroundColor: 'rgba(16, 185, 129, 1)',
            pointBorderColor: '#fff',
            pointBorderWidth: 2,
            pointHoverBackgroundColor: '#fff',
            pointHoverBorderColor: 'rgba(16, 185, 129, 1)',
            pointHoverBorderWidth: 3
          },
          {
            label: 'Profit',
            data: profitData,
            borderColor: 'rgba(99, 102, 241, 1)',
            backgroundColor: profitGradient,
            borderWidth: 3,
            fill: true,
            tension: 0.4,
            pointRadius: 4,
            pointHoverRadius: 7,
            pointBackgroundColor: 'rgba(99, 102, 241, 1)',
            pointBorderColor: '#fff',
            pointBorderWidth: 2,
            pointHoverBackgroundColor: '#fff',
            pointHoverBorderColor: 'rgba(99, 102, 241, 1)',
            pointHoverBorderWidth: 3
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false
        },
        plugins: {
          legend: {
            display: true,
            position: 'top',
            align: 'end',
            labels: {
              usePointStyle: true,
              padding: 15,
              font: {
                size: 12,
                weight: '600'
              },
              color: legendColor  // FIX: was hardcoded dark rgba
            }
          },
          tooltip: {
            enabled: true,
            backgroundColor: 'rgba(0, 0, 0, 0.9)',
            titleColor: '#fff',
            bodyColor: '#fff',
            borderColor: 'rgba(255, 255, 255, 0.1)',
            borderWidth: 1,
            padding: 12,
            displayColors: true,
            callbacks: {
              label: function(context) {
                let label = context.dataset.label || '';
                if (label) label += ': ';
                label += window.fmt(context.parsed.y);
                return label;
              }
            }
          }
        },
        scales: {
          x: {
            grid: {
              display: false,
              drawBorder: false
            },
            ticks: {
              color: tickColor,   // FIX: was hardcoded dark rgba
              font: { size: 11 }
            }
          },
          y: {
            beginAtZero: true,
            grid: {
              color: gridColor,   // FIX: was hardcoded dark rgba
              drawBorder: false
            },
            ticks: {
              color: tickColor,   // FIX: was hardcoded dark rgba
              font: { size: 11 },
              callback: function(value) {
                return '₦' + (value / 1000).toFixed(0) + 'k';
              }
            }
          }
        }
      }
    });

    const updatedEl = $('reportChartUpdated');
    if (updatedEl) {
      updatedEl.textContent = `Updated: ${new Date().toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
    }
    } catch(e) { errlog('renderReportsChart', e); }
  }

  // FIX 10: Returns a DOM node instead of an HTML string — caller uses appendChild, not innerHTML.
  function renderTop3Products(start, end) {
    const salesInRange = getSalesInRange(start, end);
    const productPerformance = {};
    salesInRange.forEach(s => {
      if (!productPerformance[s.productId]) productPerformance[s.productId] = { qty: 0, revenue: 0, profit: 0 };
      productPerformance[s.productId].qty += s.qty;
      productPerformance[s.productId].revenue += (s.price * s.qty);
      productPerformance[s.productId].profit += ((s.price - s.cost) * s.qty);
    });

    const topPerformers = Object.entries(productPerformance)
      .sort((a, b) => b[1].profit - a[1].profit)
      .slice(0, 3);

    const fragment = document.createDocumentFragment();

    if (topPerformers.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'small';
      empty.style.cssText = 'padding:20px;text-align:center;color:var(--text-muted)';
      empty.textContent = 'No sales in this period';
      fragment.appendChild(empty);
      return fragment;
    }

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:12px;';
    const medals = ['🥇', '🥈', '🥉'];

    topPerformers.forEach(([productId, metrics], idx) => {
      const product = state.products.find(p => p.id === productId);
      const productName = product ? product.name : 'Unknown Product';

      const card = document.createElement('div');
      card.style.cssText = 'padding:12px;background:var(--card-glass);border-radius:8px;display:flex;justify-content:space-between;align-items:center;border:1px solid var(--border-glass);';

      const left = document.createElement('div');
      left.style.cssText = 'display:flex;align-items:center;gap:12px;';
      const medalSpan = document.createElement('span');
      medalSpan.style.fontSize = '24px';
      medalSpan.textContent = medals[idx] || '🏅';
      const nameBlock = document.createElement('div');
      const nameEl = document.createElement('div');
      nameEl.style.cssText = 'font-weight:600;color:var(--text-primary);';
      nameEl.textContent = productName;
      const unitsEl = document.createElement('div');
      unitsEl.className = 'small';
      unitsEl.style.color = 'var(--text-secondary)';
      unitsEl.textContent = metrics.qty + ' units sold';
      nameBlock.appendChild(nameEl);
      nameBlock.appendChild(unitsEl);
      left.appendChild(medalSpan);
      left.appendChild(nameBlock);

      const right = document.createElement('div');
      right.style.textAlign = 'right';
      const profitEl = document.createElement('div');
      profitEl.style.cssText = 'font-weight:700;color:var(--money-text);font-size:16px;';
      profitEl.textContent = fmt(metrics.profit);
      const profitLbl = document.createElement('div');
      profitLbl.className = 'small';
      profitLbl.style.color = 'var(--text-muted)';
      profitLbl.textContent = 'profit';
      right.appendChild(profitEl);
      right.appendChild(profitLbl);

      card.appendChild(left);
      card.appendChild(right);
      wrap.appendChild(card);
    });

    fragment.appendChild(wrap);
    return fragment;
  }

  function renderReports(range = currentReportRange) {
    try {
    currentReportRange = range;
    const reportRangeButtons = Array.from(document.querySelectorAll('.report-range-btn'));
    const reportMini = $('reportMini'), reportSummary = $('reportSummary'), reportBreakdown = $('reportBreakdown');
    reportRangeButtons.forEach(b => b.classList.toggle('active', b.dataset.range === range));
    const buckets = createBuckets(range);
    const rangeStart = buckets[0].start, rangeEnd = buckets[buckets.length-1].end;
    const totalMetrics = aggregateSalesInRange(rangeStart, rangeEnd);
    if (reportMini) reportMini.textContent = fmt(totalMetrics.revenue);
    if (reportSummary) {
      reportSummary.innerHTML = '';
      const wrap = document.createElement('div');
      wrap.className = 'report-summary-stack';

      // Margin multiplier: profit / revenue ratio, clamped to 0–100
      const marginPct = totalMetrics.revenue > 0
        ? Math.min(100, Math.round((totalMetrics.profit / totalMetrics.revenue) * 100))
        : 0;

      const metrics = [
        {
          label: 'Revenue',
          value: fmt(totalMetrics.revenue),
          accent: 'var(--brand)',
          sub: range === 'daily' ? 'Last 7 days' : range === 'weekly' ? 'Last 4 weeks' : 'Last 6 months'
        },
        {
          label: 'Profit',
          value: fmt(totalMetrics.profit),
          accent: 'var(--money-text)',
          sub: marginPct + '% margin'
        },
        {
          label: 'Units Sold',
          value: String(totalMetrics.units),
          accent: 'var(--warn)',
          sub: totalMetrics.units === 1 ? '1 item' : totalMetrics.units + ' items'
        }
      ];

      metrics.forEach(function(m) {
        const row = document.createElement('div');
        row.className = 'report-stat-row';
        // Left accent bar
        const bar = document.createElement('div');
        bar.className = 'report-stat-bar';
        bar.style.background = m.accent;
        // Text block
        const body = document.createElement('div');
        body.className = 'report-stat-body';
        // Label
        const lbl = document.createElement('div');
        lbl.className = 'report-stat-label';
        lbl.textContent = m.label;
        // Sub
        const sub = document.createElement('div');
        sub.className = 'report-stat-sub';
        sub.textContent = m.sub;
        body.appendChild(lbl);
        body.appendChild(sub);
        // Value — textContent only, no interpolation into HTML
        const val = document.createElement('div');
        val.className = 'report-stat-value';
        val.textContent = m.value;
        row.appendChild(bar);
        row.appendChild(body);
        row.appendChild(val);
        wrap.appendChild(row);
      });

      reportSummary.appendChild(wrap);
    }

    const reportChartCard = $('reportChartCard');
    if (reportChartCard && reportChartCard.parentNode) {
      const parent = reportChartCard.parentNode;
      const reportSummaryEl = $('reportSummary');
      if (reportSummaryEl && reportSummaryEl.nextSibling !== reportChartCard) {
        parent.insertBefore(reportChartCard, reportSummaryEl.nextSibling);
      }
    }

    renderReportsChart(buckets);

    const top3Container = $('top3Container');
    if (top3Container) {
      top3Container.remove();
    }
    const newTop3Container = document.createElement('div');
    newTop3Container.id = 'top3Container';
    newTop3Container.style.cssText = 'margin-top:12px;background:var(--card-glass);padding:12px;border-radius:12px;border:1px solid var(--border-glass)';
    newTop3Container.innerHTML = '';
    const top3Heading = document.createElement('div');
    top3Heading.style.cssText = 'font-weight:700;margin-bottom:12px;color:var(--text-primary);';
    top3Heading.textContent = '🏆 Top 3 Products (by profit)';
    newTop3Container.appendChild(top3Heading);
    newTop3Container.appendChild(renderTop3Products(rangeStart, rangeEnd));
    
    const reportChartCardEl = $('reportChartCard');
    if (reportChartCardEl && reportChartCardEl.parentNode) {
      reportChartCardEl.parentNode.insertBefore(newTop3Container, reportChartCardEl.nextSibling);
    }

    if (reportBreakdown) {
      reportBreakdown.innerHTML = '';
      const outer = document.createElement('div');
      outer.style.cssText = 'background:var(--card-glass);padding:10px;border-radius:12px;border:1px solid var(--border-glass);margin-top:12px';
      const tbl = document.createElement('table');
      tbl.style.cssText = 'width:100%;border-collapse:collapse';
      const thead = document.createElement('thead');
      thead.innerHTML = `<tr style="text-align:left"><th style="padding:8px">Period</th><th style="padding:8px">Units</th><th style="padding:8px">Revenue</th><th style="padding:8px">Profit</th><th style="padding:8px">Margin</th></tr>`;
      tbl.appendChild(thead);
      const tbody = document.createElement('tbody');
      for (const b of buckets) {
        const m = aggregateSalesInRange(b.start, b.end);
        const margin = m.revenue > 0 ? ((m.profit / m.revenue) * 100).toFixed(0) : 0;
              const tr = document.createElement('tr');
      // FIX: Darker border color for dark mode compatibility and tighter padding
      const borderStyle = 'border-top: 1px solid rgba(255,255,255,0.05)';
      tr.innerHTML = `
        <td style="padding:10px 8px; ${borderStyle}; color:var(--text-secondary);">${escapeHtml(b.label)}</td>
        <td style="padding:10px 8px; ${borderStyle};">${m.units}</td>
        <td style="padding:10px 8px; ${borderStyle};">${fmt(m.revenue)}</td>
        <td style="padding:10px 8px; ${borderStyle}; color:var(--money-text);">${fmt(m.profit)}</td>
        <td style="padding:10px 8px; ${borderStyle}; opacity:0.8;">${margin}%</td>
      `;
      tbody.appendChild(tr);

      }
      tbl.appendChild(tbody);
      outer.appendChild(tbl);
      reportBreakdown.appendChild(outer);

      if (range === 'monthly') {
        const notice = document.createElement('div');
        notice.style.cssText = 'margin-top:10px;padding:10px 14px;background:rgba(245,158,11,0.07);border:1px solid rgba(245,158,11,0.2);border-radius:10px;font-size:11.5px;color:rgba(255,255,255,0.4);line-height:1.55;';
        notice.textContent = '⚠ Data beyond 90 days is stored on this device only. Clearing browser storage will remove it.';
        reportBreakdown.appendChild(notice);
      }

      // Spacer accounts for the fixed navbar height + Android gesture bar safe area.
      // env(safe-area-inset-bottom) is 0 in desktop/Acode, ~34px in installed PWA.
      // env(safe-area-inset-bottom) is 0 in desktop/Acode, ~34px in installed PWA.
      const spacer = document.createElement('div');
      spacer.style.cssText = 'height:calc(var(--nav-h, 68px) + 16px + env(safe-area-inset-bottom));flex-shrink:0;pointer-events:none;';
      reportBreakdown.appendChild(spacer);
    }
    } catch(e) { errlog('renderReports', e); const el=$('reportsPanel'); if(el){const d=document.createElement('div');d.className='small';d.style.cssText='padding:20px;text-align:center;';d.textContent='Display error — pull to refresh.';el.appendChild(d);} }
  }

  function initReportsHandlers() {
    const reportRangeButtons = Array.from(document.querySelectorAll('.report-range-btn'));
    reportRangeButtons.forEach(b => b.addEventListener('click', function () { renderReports(this.dataset.range); }));
    const exportReport = $('exportReport');
    if (exportReport) {
      exportReport.addEventListener('click', function () {
        const header = ['Date','Time','Product','Category','Qty','UnitPrice','Total','Cost','Profit','Payment','Barcode','SaleID'];
        const rows = [header];
        let grandTotal = 0, grandProfit = 0;
        (state.sales || []).slice().sort((a,b) => a.ts - b.ts).forEach(s => {
          const p = state.products.find(x => x.id === s.productId);
          const name    = s.productName || p?.name || s.productId;
          const barcode = s.barcode     || p?.barcode || '';
          const cat     = s.category    || p?.category || '';
          const pay     = s.paymentMethod || '';
          const total   = window.n(s.price) * window.n(s.qty);
          const profit  = (window.n(s.price) - window.n(s.cost)) * window.n(s.qty);
          const dt      = new Date(s.ts);
          const date    = dt.toLocaleDateString('en-GB');
          const time    = dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
          grandTotal  += total;
          grandProfit += profit;
          rows.push([date, time, name, cat, s.qty, s.price, total, s.cost, profit, pay, barcode, s.id]);
        });
        rows.push(['','','','','','TOTAL','₦'+grandTotal,'','₦'+grandProfit,'','','']);
        generateCsv(rows, 'sales_all');
      });
    }
    const exportCurrentReport = $('exportCurrentReport');
    if (exportCurrentReport) {
      exportCurrentReport.addEventListener('click', function () {
        const buckets = createBuckets(currentReportRange);
        const start = buckets[0].start, end = buckets[buckets.length - 1].end;
        const salesInRange = getSalesInRange(start, end);
        const header = ['Date','Time','Product','Category','Qty','UnitPrice','Total','Cost','Profit','Payment','Barcode','SaleID'];
        const rows = [header];
        let grandTotal = 0, grandProfit = 0;
        salesInRange.slice().sort((a,b) => a.ts - b.ts).forEach(s => {
          const p = state.products.find(x => x.id === s.productId);
          const name    = s.productName || p?.name || s.productId;
          const barcode = s.barcode     || p?.barcode || '';
          const cat     = s.category    || p?.category || '';
          const pay     = s.paymentMethod || '';
          const total   = window.n(s.price) * window.n(s.qty);
          const profit  = (window.n(s.price) - window.n(s.cost)) * window.n(s.qty);
          const dt      = new Date(s.ts);
          const date    = dt.toLocaleDateString('en-GB');
          const time    = dt.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
          grandTotal  += total;
          grandProfit += profit;
          rows.push([date, time, name, cat, s.qty, s.price, total, s.cost, profit, pay, barcode, s.id]);
        });
        rows.push(['','','','','','TOTAL','₦'+grandTotal,'','₦'+grandProfit,'','','']);
        generateCsv(rows, `sales_range_${currentReportRange}`);
      });
    }
  }

  function generateCsv(rows, baseFilename = 'report') {
    const csv = rows.map(r => r.map(c => `"${String(c).replace(/"/g,'""')}"`).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseFilename}_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }


  // ─── §14a  Report Utilities ───────────────────────────────────────────────
  function calculateStockoutPrediction(product) {
    const last30Days = Date.now() - (30 * 24 * 60 * 60 * 1000);
    const recentSales = state.sales.filter(s => s.productId === product.id && s.ts >= last30Days);
    if (recentSales.length === 0) return null;
    
    const totalSold = recentSales.reduce((sum, s) => sum + s.qty, 0);
    const dailyRate = totalSold / 30;
    
    if (dailyRate === 0) return null;
    const daysUntilStockout = Math.min(90, Math.floor(product.qty / dailyRate));
    return { daysUntilStockout, dailyRate };
  }

  function calculateMarginOptimization(product) {
    const currentMargin = product.price > 0 ? ((product.price - product.cost) / product.price) * 100 : 0;
    const suggestedPrice = product.cost * 1.5;
    const potentialMargin = ((suggestedPrice - product.cost) / suggestedPrice) * 100;
    const priceDiff = suggestedPrice - product.price;
    
    return {
      currentMargin: currentMargin.toFixed(1),
      suggestedPrice,
      potentialMargin: potentialMargin.toFixed(1),
      priceDiff
    };
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // INSIGHTS ENGINE v2
  // ─────────────────────────────────────────────────────────────────────────
  // Two-layer system:
  //   Layer 1 — Local math (instant, offline, always runs).
  //             Computes 6 signals from state.sales + state.products.
  //             Fixed bugs vs v1: minimum data thresholds, separate prev7
  //             window, margin floor adjusted for NG market, cash-trap uses
  //             first-sale date not createdAt, trend card only shown with data.
  //   Layer 2 — Gemini 2.0 Flash (free tier, only on explicit "Ask AI" tap).
  //             Receives a compressed business snapshot (~400 tokens).
  //             Returns a plain-English narrative the vendor can act on.
  //             Key stored in supabase-config.js as window.__QS_GEMINI_KEY.
  //             If key is absent or request fails, falls back to layer 1 only.
  // ═══════════════════════════════════════════════════════════════════════════

  // ── DOM HELPERS (all pure DOM, no innerHTML with user data) ───────────────

  // ═══════════════════════════════════════════════════════════════════════════
  // §15  INSIGHTS & COPILOT — signals, insight DOM, copilot session,
  //                           merchant memory, Gemini AI, generateAdvancedInsights
  // ═══════════════════════════════════════════════════════════════════════════
  function _insCard(borderColor, bg) {
    const el = document.createElement('div');
    el.style.cssText = [
      'border-radius:16px;overflow:hidden;',
      'border:1px solid ' + borderColor + ';',
      'background:' + bg + ';',
      'margin-bottom:2px;',
    ].join('');
    return el;
  }

  function _insCardHead(el, emoji, title, subtitle) {
    const hdr = document.createElement('div');
    hdr.style.cssText = 'padding:14px 16px 10px;border-bottom:1px solid var(--border-glass);';
    const top = document.createElement('div');
    top.style.cssText = 'display:flex;align-items:center;gap:8px;';
    const em = document.createElement('span');
    em.style.cssText = 'font-size:18px;line-height:1;';
    em.textContent = emoji;
    const ttl = document.createElement('span');
    ttl.style.cssText = 'font-weight:700;font-size:15px;color:var(--text-primary);';
    ttl.textContent = title;
    top.appendChild(em); top.appendChild(ttl);
    hdr.appendChild(top);
    if (subtitle) {
      const sub = document.createElement('div');
      sub.style.cssText = 'font-size:12px;color:var(--text-muted);margin-top:3px;margin-left:26px;';
      sub.textContent = subtitle;
      hdr.appendChild(sub);
    }
    el.appendChild(hdr);
  }

  function _insRow(parent, nameTxt, subTxt, btnLabel, btnColor, btnData) {
    const row = document.createElement('div');
    row.style.cssText = [
      'display:flex;justify-content:space-between;align-items:center;',
      'padding:9px 14px;margin:0 8px 6px;',
      'background:var(--border-subtle);border-radius:10px;',
    ].join('');
    const left = document.createElement('div');
    left.style.cssText = 'flex:1;min-width:0;margin-right:10px;';
    const nm = document.createElement('div');
    nm.style.cssText = 'font-weight:600;font-size:13.5px;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;';
    nm.textContent = nameTxt;
    const sb = document.createElement('div');
    sb.style.cssText = 'font-size:11.5px;color:var(--text-muted);margin-top:2px;';
    sb.textContent = subTxt;
    left.appendChild(nm); left.appendChild(sb);
    row.appendChild(left);
    if (btnLabel) {
      const btn = document.createElement('button');
      btn.className = 'ai-action-btn';
      btn.type = 'button';
      btn.style.cssText = [
        'background:' + btnColor + ';border:0;',
        'padding:6px 11px;border-radius:8px;',
        'font-size:12px;font-weight:700;color:#fff;',
        'cursor:pointer;white-space:nowrap;flex-shrink:0;',
        '-webkit-tap-highlight-color:transparent;',
      ].join('');
      btn.textContent = btnLabel;
      Object.entries(btnData).forEach(([k,v]) => btn.dataset[k] = v);
      row.appendChild(btn);
    }
    parent.appendChild(row);
  }

  function _insFootnote(parent, txt) {
    const d = document.createElement('div');
    d.style.cssText = 'padding:2px 16px 12px;font-size:12px;color:var(--text-muted);line-height:1.55;';
    d.textContent = txt;
    parent.appendChild(d);
  }

  function _safeStr(value, fallback) {
    const txt = value == null ? '' : String(value).trim();
    return txt || (fallback || '');
  }

  function _normKey(value) {
    return _safeStr(value).toLowerCase();
  }

  function _completenessScore(product) {
    let score = 0;
    if (product && (product.image || product.image2)) score += 35;
    if (_safeStr(product && product.description).length >= 24) score += 35;
    if (_safeStr(product && product.category)) score += 15;
    if (product && Number(product.price) > 0) score += 10;
    if (product && Number(product.qty) > 0) score += 5;
    return score;
  }

  function _contentHookForProduct(product) {
    const blob = [
      _safeStr(product && product.name),
      _safeStr(product && product.category),
      _safeStr(product && product.description),
    ].join(' ').toLowerCase();

    if (/perfume|fragrance|cologne|scent|edp|edt|eau de|roll.on|body.*mist|mist.*body/.test(blob)) {
      return 'Film the spray, name the mood it creates, and show who it\'s for.';
    }
    if (/shoe|sneaker|sandal|slipper|bag|dress|shirt|top|jean|wear|fashion|cap|jacket/.test(blob)) {
      return 'Try-on clip, outfit pairing, and a close-up of the fit.';
    }
    if (/beauty|skin|hair|cream|soap|lotion|makeup|beard|body.*oil|serum|toner/.test(blob)) {
      return 'Show texture, a before/after result, and the problem it solves in 5 seconds.';
    }
    if (/food|snack|drink|beverage|rice|spice|chocolate|cereal|tea|coffee|bread|chin/.test(blob)) {
      return 'Show the portion size, open pack, and a daily-use or bundle angle.';
    }
    if (/phone|charger|cable|battery|earbud|headphone|power|electronic|tech|speaker/.test(blob)) {
      return 'Show a demo, the key feature, and compatibility in one fast clip.';
    }
    if (/home|kitchen|clean|house|storage|utility|school|baby|office/.test(blob)) {
      return 'Show the item in use, the before state, and the result in one shot.';
    }
    return 'Lead with the problem it solves, then show the product in use.';
  }

  function _buildGrowthBrief(sig) {
    const s = sig.s || { products: [], sales: [] };
    const products = Array.isArray(s.products) ? s.products : [];
    const inStock = products.filter(function(p) { return Number(p.qty) > 0; });
    const total = Math.max(products.length, 1);

    const counts = {
      image: products.filter(function(p) { return !!(p.image || p.image2); }).length,
      description: products.filter(function(p) { return _safeStr(p.description).length >= 24; }).length,
      category: products.filter(function(p) { return !!_safeStr(p.category); }).length,
      barcode: products.filter(function(p) { return !!_safeStr(p.barcode); }).length,
      price: products.filter(function(p) { return Number(p.price) > 0; }).length,
      stock: inStock.length,
    };

    const visibilityScore = Math.max(0, Math.min(100, Math.round(
      (counts.image / total) * 35 +
      (counts.description / total) * 35 +
      (counts.category / total) * 15 +
      (counts.price / total) * 10 +
      (counts.stock / total) * 5
    )));

    const ranked = products.map(function(p) {
      const missing = [];
      if (!(p.image || p.image2)) missing.push('image');
      if (_safeStr(p.description).length < 24) missing.push('description');
      if (!_safeStr(p.category)) missing.push('category');
      if (!(Number(p.price) > 0)) missing.push('price');
      return { product: p, score: _completenessScore(p), missing: missing };
    }).sort(function(a, b) {
      if (a.score !== b.score) return a.score - b.score;
      return _safeStr(a.product && a.product.name).localeCompare(_safeStr(b.product && b.product.name));
    });

    const bestSeller = (sig.topByProfit && sig.topByProfit[0] && sig.topByProfit[0].product) || inStock[0] || products[0] || null;
    const promote = [];
    (sig.topByProfit || []).forEach(function(item) {
      if (item && item.product && Number(item.product.qty) > 0 && promote.indexOf(item.product) === -1) {
        promote.push(item.product);
      }
    });
    inStock.sort(function(a, b) {
      return _completenessScore(b) - _completenessScore(a);
    }).forEach(function(p) {
      if (promote.length < 3 && promote.indexOf(p) === -1) promote.push(p);
    });

    const fixNow = ranked.filter(function(item) {
      return item.missing.length > 0 || item.score < 70;
    }).slice(0, 4);

    const lowStockHero = (sig.restockAlerts || []).filter(function(item) {
      return item && item.product && Number(item.product.qty) > 0;
    }).sort(function(a, b) {
      return a.daysLeft - b.daysLeft;
    }).slice(0, 3);

    const weakMarginFastMover = (sig.priceOpps || []).slice(0, 3);
    const deadStock = (sig.cashTraps || []).slice(0, 3);

    return {
      total: products.length,
      visibilityScore: visibilityScore,
      counts: counts,
      bestSeller: bestSeller,
      promote: promote.slice(0, 3),
      fixNow: fixNow,
      lowStockHero: lowStockHero,
      weakMarginFastMover: weakMarginFastMover,
      deadStock: deadStock,
      contentHookForProduct: _contentHookForProduct,
      completenessScore: _completenessScore,
    };
  }

  // ── SIGNAL COMPUTATION ────────────────────────────────────────────────────
  function _computeSignals() {
    // Use the safe frozen copy — never access raw closure state directly.
    const s = window.__QS_APP && window.__QS_APP.getState ? window.__QS_APP.getState() : { products: [], sales: [], notes: [] };
    const now = Date.now();
    const D   = 86400000; // ms per day

    const last7  = now - 7  * D;
    const last14 = now - 14 * D; // start of "previous 7 days" window
    const last30 = now - 30 * D;
    const last60 = now - 60 * D;

    function salesIn(pid, from, to) {
      to = to || now;
      return s.sales.filter(x => x.productId === pid && x.ts >= from && x.ts < to);
    }
    function sumQty(arr)     { return arr.reduce(function(a,x){ return a + x.qty; }, 0); }
    function sumRevenue(arr) { return arr.reduce(function(a,x){ return a + x.price * x.qty; }, 0); }
    function sumProfit(arr)  { return arr.reduce(function(a,x){ return a + (x.price - x.cost) * x.qty; }, 0); }

    const sales7     = s.sales.filter(x => x.ts >= last7);
    const salesPrev7 = s.sales.filter(x => x.ts >= last14 && x.ts < last7);
    const rev7       = sumRevenue(sales7);
    const revPrev7   = sumRevenue(salesPrev7);
    const prof7      = sumProfit(sales7);
    const txCount7   = sales7.length;

    // Trend
    const trendPct = revPrev7 > 0 ? ((rev7 - revPrev7) / revPrev7) * 100 : null;
    const dayTotals = {};
    sales7.forEach(function(sale) {
      const day = new Date(sale.ts).toLocaleDateString('en-NG', { weekday: 'short' });
      dayTotals[day] = (dayTotals[day] || 0) + sale.price * sale.qty;
    });
    const bestDayEntry = Object.entries(dayTotals).sort(function(a,b){ return b[1]-a[1]; })[0] || null;

    // 1. Restock alerts — FIXED: use actual sales days count not fixed 30
    //    to avoid false alerts on intermittently sold products.
    const restockAlerts = [];
    s.products.forEach(function(p) {
      const recent = salesIn(p.id, last30);
      if (recent.length < 2) return; // need at least 2 sales to establish a rate
      const salesDays = new Set(recent.map(x => Math.floor(x.ts / D))).size;
      const dailyRate = sumQty(recent) / Math.max(salesDays, 1);
      if (p.qty === 0) {
        restockAlerts.push({ product: p, daysLeft: 0, dailyRate,
          lostDaily: Math.round(dailyRate * p.price),
          suggest: Math.ceil(dailyRate * 14) });
      } else {
        const daysLeft = Math.floor(p.qty / dailyRate);
        if (daysLeft <= 7) {
          restockAlerts.push({ product: p, daysLeft, dailyRate,
            lostDaily: Math.round(dailyRate * p.price),
            suggest: Math.ceil(dailyRate * 14) });
        }
      }
    });
    restockAlerts.sort(function(a,b){ return a.daysLeft - b.daysLeft; });

    // 2. Profit leak — FIXED: margin floor 10% (realistic for NG market),
    //    minimum 5 sales in 30 days to avoid noise on slow movers.
    const profitLeaks = [];
    s.products.forEach(function(p) {
      if (!p.price || !p.cost || p.price <= p.cost) return;
      const recent = salesIn(p.id, last30);
      const qty30  = sumQty(recent);
      if (qty30 < 5) return;
      const margin = ((p.price - p.cost) / p.price) * 100;
      if (margin < 10) {
        const betterPrice  = Math.ceil(p.cost / 0.78); // target 22% margin
        const gainIfFixed  = (betterPrice - p.price) * qty30;
        const profitMade   = sumProfit(recent);
        const revMade      = sumRevenue(recent);
        profitLeaks.push({ product: p, margin, qty30, profitMade, revMade, betterPrice, gainIfFixed });
      }
    });
    profitLeaks.sort(function(a,b){ return b.revMade - a.revMade; });

    // 3. Bestsellers by profit this week — require at least 2 transactions
    const perfMap = {};
    sales7.forEach(function(sale) {
      if (!perfMap[sale.productId]) perfMap[sale.productId] = { profit:0, qty:0, revenue:0, txCount:0 };
      perfMap[sale.productId].profit  += (sale.price - sale.cost) * sale.qty;
      perfMap[sale.productId].qty     += sale.qty;
      perfMap[sale.productId].revenue += sale.price * sale.qty;
      perfMap[sale.productId].txCount += 1;
    });
    const topByProfit = Object.entries(perfMap)
      .filter(function(e){ return e[1].txCount >= 2; })
      .map(function(e) {
        return Object.assign({ product: s.products.find(function(p){ return p.id === e[0]; }) }, e[1]);
      })
      .filter(function(x){ return x.product; })
      .sort(function(a,b){ return b.profit - a.profit; })
      .slice(0, 3);

    // 4. Cash traps — FIXED: use first-ever sale date to anchor age,
    //    not createdAt (which is when the product was added to the app).
    //    A product with no sales at all uses createdAt as fallback.
    const cashTraps = [];
    s.products.forEach(function(p) {
      if (p.qty <= 0) return;
      const allSales = s.sales.filter(function(x){ return x.productId === p.id; });
      const firstSaleTs = allSales.length
        ? Math.min.apply(null, allSales.map(function(x){ return x.ts; }))
        : (p.createdAt || now);
      const age = now - firstSaleTs;
      if (age < 45 * D) return; // skip genuinely new products
      const hasSalesRecently = allSales.some(function(x){ return x.ts >= last60; });
      if (!hasSalesRecently) {
        const daysIdle    = Math.floor(age / D);
        const trapped    = (p.cost || 0) * p.qty;
        const clearPrice = Math.floor(p.price * 0.80);
        cashTraps.push({ product: p, trapped, clearPrice, qty: p.qty, daysIdle });
      }
    });
    cashTraps.sort(function(a,b){ return b.trapped - a.trapped; });
    const totalTrapped = cashTraps.reduce(function(a,x){ return a + x.trapped; }, 0);

    // 5. Price opportunity — selling fast (≥3 in 7 days) but margin < 20%
    const priceOpps = [];
    s.products.forEach(function(p) {
      if (!p.price || !p.cost || p.price <= p.cost) return;
      const recent = salesIn(p.id, last7);
      const qty7   = sumQty(recent);
      if (qty7 < 3) return;
      const margin = ((p.price - p.cost) / p.price) * 100;
      if (margin < 20) {
        const nudgePrice  = Math.ceil(p.price * 1.08); // conservative 8% nudge
        const extraProfit = (nudgePrice - p.price) * qty7 * 4;
        priceOpps.push({ product: p, margin, qty7, nudgePrice, extraProfit });
      }
    });
    priceOpps.sort(function(a,b){ return b.extraProfit - a.extraProfit; });

    return {
      s, now, rev7, revPrev7, prof7, txCount7, trendPct, bestDayEntry,
      restockAlerts, profitLeaks, topByProfit, cashTraps, totalTrapped, priceOpps
    };
  }

  // ── BUILD LOCAL INSIGHT DOM (Layer 1) ─────────────────────────────────────
  function _buildInsightDom(sig, includeAskAiBtn) {
    const growth = _buildGrowthBrief(sig);
    const { s, rev7, revPrev7, prof7, txCount7, trendPct, bestDayEntry,
            restockAlerts, profitLeaks, topByProfit,
            cashTraps, totalTrapped, priceOpps } = sig;

    const wrap = document.createElement('div');
    wrap.style.cssText = 'display:flex;flex-direction:column;gap:10px;padding:4px 0 16px;';

    // ── EMPTY STORE GUARD ─────────────────────────────────────────────────────
    // A store with no products has no signals to analyse. Show a focused
    // onboarding card instead of a misleading 0/100 score.
    if (!s.products || s.products.length === 0) {
      const card = document.createElement('div');
      card.style.cssText = [
        'background:var(--card-glass);border:1px solid var(--border-glass);',
        'border-radius:16px;padding:20px 18px;',
        'display:flex;flex-direction:column;gap:12px;',
      ].join('');

      const title = document.createElement('div');
      title.style.cssText = 'font-size:15px;font-weight:800;color:var(--text-primary);';
      title.textContent = '👋 Welcome — let\'s build your store';

      const body = document.createElement('div');
      body.style.cssText = 'font-size:13px;color:var(--text-secondary);line-height:1.6;';
      body.textContent = 'Your store has no products yet. Insights and growth signals will appear here once you add your first item.';

      const steps = [
        { n: '1', text: 'Add your first product — name, price, and a photo' },
        { n: '2', text: 'Set a category so buyers can filter your catalog' },
        { n: '3', text: 'Write at least one sentence of description per product' },
        { n: '4', text: 'Come back here — the copilot will have real advice' },
      ];

      const list = document.createElement('div');
      list.style.cssText = 'display:flex;flex-direction:column;gap:8px;';
      steps.forEach(function(step) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;';
        const num = document.createElement('div');
        num.style.cssText = [
          'width:22px;height:22px;border-radius:50%;flex-shrink:0;',
          'background:var(--brand-glow);border:1px solid var(--accent-primary);',
          'display:flex;align-items:center;justify-content:center;',
          'font-size:11px;font-weight:800;color:#a78bfa;',
        ].join('');
        num.textContent = step.n;
        const txt = document.createElement('div');
        txt.style.cssText = 'font-size:12.5px;color:var(--text-secondary);line-height:1.5;padding-top:2px;';
        txt.textContent = step.text;
        row.appendChild(num);
        row.appendChild(txt);
        list.appendChild(row);
      });

      card.appendChild(title);
      card.appendChild(body);
      card.appendChild(list);
      wrap.appendChild(card);
      return wrap;
    }
    // ── END EMPTY STORE GUARD ─────────────────────────────────────────────────

    // ─────────────────────────────────────────────────────────────────────
    // SECTION 1 — STOREFRONT SCORE
    // Visual and direct. Shows vendor what shoppers see. Sets context for
    // everything below. Merges old "Growth Snapshot" + "Visibility & Listing
    // Quality" into one coherent view — no redundancy.
    // ─────────────────────────────────────────────────────────────────────
    {
      const score = growth.visibilityScore;
      const scoreColor = score >= 80 ? 'var(--brand-text)' : score >= 55 ? '#f59e0b' : '#ef4444';
      const scoreBg    = score >= 80 ? 'var(--card-glass)' : score >= 55 ? 'rgba(245,158,11,0.12)' : 'rgba(239,68,68,0.12)';
      const scoreBorder= score >= 80 ? 'var(--border-glass)' : score >= 55 ? 'rgba(245,158,11,0.3)' : 'rgba(239,68,68,0.3)';

      const card = document.createElement('div');
      card.style.cssText = [
        'background:var(--card-glass);border:1px solid var(--border-glass);',
        'border-radius:16px;overflow:hidden;',
      ].join('');

      // Score bar header
      const bar = document.createElement('div');
      bar.style.cssText = [
        'display:flex;align-items:center;gap:14px;padding:16px 16px 12px;',
      ].join('');

      const ring = document.createElement('div');
      ring.style.cssText = [
        'width:56px;height:56px;border-radius:50%;flex-shrink:0;',
        'border:3px solid ' + scoreBorder + ';',
        'background:' + scoreBg + ';',
        'display:flex;flex-direction:column;align-items:center;justify-content:center;',
      ].join('');
      const ringVal = document.createElement('div');
      ringVal.style.cssText = 'font-size:16px;font-weight:900;line-height:1;color:' + scoreColor + ';';
      ringVal.textContent = score;
      const ringSub = document.createElement('div');
      ringSub.style.cssText = 'font-size:8px;font-weight:700;color:var(--text-muted);letter-spacing:0.3px;text-transform:uppercase;margin-top:2px;';
      ringSub.textContent = '/100';
      ring.appendChild(ringVal);
      ring.appendChild(ringSub);

      const barRight = document.createElement('div');
      barRight.style.cssText = 'flex:1;min-width:0;';
      const barTitle = document.createElement('div');
      barTitle.style.cssText = 'font-size:13px;font-weight:800;color:var(--text-primary);margin-bottom:3px;';
      barTitle.textContent = 'Storefront Rating';
      const barStatus = document.createElement('div');
      barStatus.style.cssText = 'font-size:12px;color:var(--text-secondary);line-height:1.5;';
      barStatus.textContent = score >= 80
        ? 'Strong. Keep listings fresh and push the top item.'
        : score >= 55
          ? 'Good base. A few fixes will lift your marketplace reach.'
          : 'Needs work. Weak listings get skipped before buyers even read the price.';
      // Progress track
      const track = document.createElement('div');
      track.style.cssText = 'height:4px;border-radius:99px;background:var(--border-glass);margin-top:8px;overflow:hidden;';
      const fill = document.createElement('div');
      fill.style.cssText = 'height:100%;border-radius:99px;background:' + scoreColor + ';width:' + score + '%;transition:width 0.6s ease;';
      track.appendChild(fill);
      barRight.appendChild(barTitle);
      barRight.appendChild(barStatus);
      barRight.appendChild(track);

      bar.appendChild(ring);
      bar.appendChild(barRight);
      card.appendChild(bar);

      // Stats strip
      const strip = document.createElement('div');
      strip.style.cssText = [
        'display:grid;grid-template-columns:repeat(3,1fr);',
        'border-top:1px solid var(--border-glass);',
      ].join('');
      [
        { label: 'With image',       val: growth.counts.image + '/' + growth.total },
        { label: 'With description', val: growth.counts.description + '/' + growth.total },
        { label: 'In marketplace',   val: growth.counts.category + '/' + growth.total },
      ].forEach(function(cell, i) {
        const cell_el = document.createElement('div');
        cell_el.style.cssText = [
          'padding:10px 8px;text-align:center;',
          i < 2 ? 'border-right:1px solid var(--border-glass);' : '',
        ].join('');
        const v = document.createElement('div');
        v.style.cssText = 'font-size:15px;font-weight:800;color:var(--text-primary);';
        v.textContent = cell.val;
        const l = document.createElement('div');
        l.style.cssText = 'font-size:10px;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.3px;margin-top:2px;';
        l.textContent = cell.label;
        cell_el.appendChild(v);
        cell_el.appendChild(l);
        strip.appendChild(cell_el);
      });
      card.appendChild(strip);

      // Today's move — contextual, one sentence
      if (growth.bestSeller || restockAlerts.length > 0 || growth.fixNow.length > 0) {
        const move = document.createElement('div');
        move.style.cssText = [
          'padding:10px 16px 12px;',
          'border-top:1px solid var(--border-glass);',
          'font-size:12.5px;color:var(--text-secondary);line-height:1.55;',
        ].join('');
        const moveLbl = document.createElement('span');
        moveLbl.style.cssText = 'font-weight:800;color:var(--text-primary);';
        moveLbl.textContent = 'Priority: ';
        let moveText = '';
        if (restockAlerts.length > 0) {
          moveText = restockAlerts.length + ' product' + (restockAlerts.length > 1 ? 's are' : ' is') + ' out or nearly out. Restock before the day is done.';
        } else if (growth.fixNow.length > 0 && growth.fixNow[0].missing.length > 0) {
          moveText = 'Add ' + growth.fixNow[0].missing[0] + ' to "' + _safeStr(growth.fixNow[0].product && growth.fixNow[0].product.name) + '" — it\'s the fastest listing win you have right now.';
        } else if (growth.bestSeller) {
          moveText = 'Make "' + _safeStr(growth.bestSeller.name) + '" the storefront hero. Turn it into a post and a short demo this week.';
        }
        move.appendChild(moveLbl);
        move.appendChild(document.createTextNode(moveText));
        card.appendChild(move);
      }

      wrap.appendChild(card);
    }

    // ─────────────────────────────────────────────────────────────────────
    // ─────────────────────────────────────────────────────────────────────
    // SECTION 2 — URGENT OPS
    // Time-sensitive signals first. Restock = money walking out the door
    // right now. Profit Leak = every sale is quietly bleeding margin.
    // Frozen Cash = working capital locked in unsold stock.
    // Only after those: growth / promotional signals.
    // ─────────────────────────────────────────────────────────────────────

    // ── CARD: RESTOCK NOW ────────────────────────────────────────────────
    if (restockAlerts.length > 0) {
      const rc = _insCard('rgba(239,68,68,0.35)', 'rgba(239,68,68,0.07)');
      _insCardHead(rc, '📦', 'Restock Now',
        restockAlerts.length + ' product' + (restockAlerts.length > 1 ? 's' : '') + ' need attention');
      const outNow = restockAlerts.filter(function(x){ return x.daysLeft === 0; });
      const soon   = restockAlerts.filter(function(x){ return x.daysLeft > 0;  });
      if (outNow.length) {
        const lbl = document.createElement('div');
        lbl.style.cssText = 'padding:8px 14px 4px;font-size:11px;font-weight:700;color:rgba(239,68,68,0.9);letter-spacing:0.5px;text-transform:uppercase';
        lbl.textContent = 'Out now';
        rc.appendChild(lbl);
        outNow.slice(0, 3).forEach(function(a) {
          _insRow(rc, a.product.name, 'Losing ~' + fmt(a.lostDaily) + '/day',
            'Restock ' + a.suggest, '#ef4444',
            { action: 'restock', productId: a.product.id, qty: String(a.suggest) });
        });
      }
      if (soon.length) {
        const lbl = document.createElement('div');
        lbl.style.cssText = 'padding:8px 14px 4px;font-size:11px;font-weight:700;color:rgba(245,158,11,0.9);letter-spacing:0.5px;text-transform:uppercase;';
        lbl.textContent = 'Running low';
        rc.appendChild(lbl);
        soon.slice(0, 3).forEach(function(a) {
          _insRow(rc, a.product.name,
            a.daysLeft + ' day' + (a.daysLeft === 1 ? '' : 's') + ' left · ' + a.product.qty + ' in stock',
            'Restock ' + a.suggest, '#f59e0b',
            { action: 'restock', productId: a.product.id, qty: String(a.suggest) });
        });
      }
      const sp = document.createElement('div'); sp.style.height = '6px';
      rc.appendChild(sp);
      wrap.appendChild(rc);
    }

    // ── CARD: PROFIT LEAK ────────────────────────────────────────────────
    if (profitLeaks.length > 0) {
      const plc = _insCard('rgba(239,68,68,0.25)', 'rgba(239,68,68,0.05)');
      _insCardHead(plc, '\u{1F4B8}', 'Profit Leak', 'High volume, low margin — cost is eating your return');
      profitLeaks.slice(0, 3).forEach(function(l) {
        _insRow(plc, l.product.name,
          l.margin.toFixed(0) + '% margin · sold ' + l.qty30 + '\u00D7 · only ' + fmt(l.profitMade) + ' profit kept',
          'Fix Price', '#ef4444',
          { action: 'edit', productId: l.product.id, price: String(l.betterPrice) });
      });
      const totalLeak = profitLeaks.slice(0,3).reduce(function(a,x){ return a + x.gainIfFixed; }, 0);
      _insFootnote(plc, 'A price fix here could recover ~' + fmt(totalLeak) + ' in profit this month without selling a single extra unit.');
      wrap.appendChild(plc);
    }

    // ── CARD: FROZEN CASH ────────────────────────────────────────────────
    // Only products with qty > 0 that haven't sold in 60+ days reach here.
    // Zero-stock items are NOT shown — they block sales, not hold cash.
    if (cashTraps.length > 0) {
      const cc2 = _insCard('rgba(244,114,182,0.22)', 'rgba(244,114,182,0.05)');
      _insCardHead(cc2, '\u2744\uFE0F', 'Frozen Cash', 'Stock sitting for 45+ days with no movement');
      cashTraps.slice(0, 3).forEach(function(c) {
        _insRow(cc2, c.product.name,
          c.daysIdle + ' day' + (c.daysIdle === 1 ? '' : 's') + ' idle · ' + (c.trapped > 0 ? fmt(c.trapped) + ' tied up' : 'add cost price to see value'),
          'Clear it', '#ec4899',
          { action: 'edit', productId: c.product.id, price: String(c.clearPrice || c.product.price || '') });
      });
      const clearHint = cashTraps[0] ? ' Consider ' + fmt(cashTraps[0].clearPrice) + ' or less on the first item.' : '';
      _insFootnote(cc2, 'A clearance price frees up working capital for faster-moving stock.' + clearHint);
      wrap.appendChild(cc2);
    }

    // ── CARD: PRICING OPPORTUNITIES ──────────────────────────────────────
    if (priceOpps.length > 0) {
      const oc = _insCard('rgba(59,130,246,0.24)', 'rgba(59,130,246,0.05)');
      _insCardHead(oc, '\u{1F4CA}', 'Price Up These Movers', 'Fast sellers you can charge more for without slowing demand');
      priceOpps.slice(0, 3).forEach(function(o) {
        _insRow(oc, o.product.name,
          o.qty7 + ' sold this week · ' + Number(o.margin).toFixed(0) + '% margin now',
          'Test price', '#3b82f6',
          { action: 'edit', productId: o.product.id, price: String(o.nudgePrice) });
      });
      _insFootnote(oc, 'Demand is proven. A small price nudge adds profit on every unit already selling.');
      wrap.appendChild(oc);
    }

    // ── CARD: LISTINGS TO FIX ─────────────────────────────────────────────
    if (growth.fixNow.length > 0) {
      const fc = _insCard('rgba(245,158,11,0.28)', 'rgba(245,158,11,0.06)');
      _insCardHead(fc, '\u{1F6E0}\uFE0F', 'Listings to Fix', 'Incomplete details that cost clicks before anyone reads the price');
      growth.fixNow.slice(0, 3).forEach(function(item) {
        const p = item.product;
        const missing = item.missing.length ? item.missing.join(', ') : 'low completeness';
        _insRow(fc, p.name || 'Untitled product',
          'Missing: ' + missing + ' · ' + item.score + '/100',
          'Fix it', '#f59e0b',
          { action: 'edit', productId: p.id, price: String(p.price || '') });
      });
      _insFootnote(fc, 'An image + description is usually enough to double the chance a shopper stops on that listing.');
      wrap.appendChild(fc);
    }

    // ── ALL CLEAR (only when truly nothing to show AND no sales at all) ──
    const hasSignals = restockAlerts.length + profitLeaks.length +
                       cashTraps.length + priceOpps.length + topByProfit.length +
                       growth.promote.length + growth.fixNow.length;
    if (!hasSignals && rev7 === 0) {
      const cl = _insCard('var(--accent-primary)', 'var(--card-glass)');
      const inner = document.createElement('div');
      inner.style.cssText = 'padding:24px 16px;text-align:center;';
      const ico = document.createElement('div'); ico.style.fontSize = '32px'; ico.style.marginBottom = '8px'; ico.textContent = '✅';
      const ttl = document.createElement('div'); ttl.style.cssText = 'font-weight:700;font-size:15px;color:var(--text-primary);margin-bottom:6px;'; ttl.textContent = 'All good for now';
      const msg = document.createElement('div'); msg.style.cssText = 'font-size:13px;color:var(--text-muted);line-height:1.6;'; msg.textContent = 'No urgent issues. Keep listing products with strong images, descriptions, and categories.';
      inner.appendChild(ico); inner.appendChild(ttl); inner.appendChild(msg);
      cl.appendChild(inner);
      wrap.appendChild(cl);
    }

    // ── ASK AI BUTTON — always rendered, state depends on key presence ──
    const aiRow = document.createElement('div');
    aiRow.style.cssText = 'padding:4px 0 2px;';
    const aiBtn = document.createElement('button');
    aiBtn.id   = 'qs-ask-ai-btn';
    aiBtn.type = 'button';

    const hasKey = !!(window.__QS_GEMINI_KEY);

    aiBtn.style.cssText = [
      'width:100%;padding:14px;border-radius:14px;border:0;',
      hasKey
        ? 'background:linear-gradient(135deg,var(--brand),var(--brand-hover));box-shadow:var(--shadow-indigo);'
        : 'background:rgba(255,255,255,0.06);border:1px solid rgba(255,255,255,0.12);',
      'color:#fff;font-size:15px;font-weight:800;cursor:pointer;',
      'display:flex;align-items:center;justify-content:center;gap:8px;',
      'letter-spacing:-0.2px;-webkit-tap-highlight-color:transparent;',
      'transition:opacity 0.15s;',
    ].join('');

    const spark = document.createElement('span');
    spark.textContent = hasKey ? '✨' : '🔑';
    const lbl = document.createElement('span');
    lbl.textContent = hasKey
      ? 'Open Growth Copilot Chat'
      : 'Enable Growth Copilot Chat';
    aiBtn.appendChild(spark);
    aiBtn.appendChild(lbl);
    aiRow.appendChild(aiBtn);
    wrap.appendChild(aiRow);

    wrap.addEventListener('click', function(e) {
      if (e.target.closest('#qs-ask-ai-btn')) {
        e.preventDefault();
        _openCopilotOverlay(sig, growth);
        return;
      }
      const btn = e.target.closest('.ai-action-btn');
      if (!btn) return;
      e.preventDefault();
      const action    = btn.dataset.action;
      const productId = btn.dataset.productId;
      const qty       = btn.dataset.qty;
      const price     = btn.dataset.price;
      closeInventoryInsight();
      setTimeout(function() {
        if (action === 'restock') {
          openModalFor('add', productId);
          setTimeout(function() {
            const qtyEl = $('modalQty');
            if (qtyEl && qty) { qtyEl.value = qty; qtyEl.focus(); }
          }, 100);
        } else if (action === 'edit') {
          setActiveView('inventory');
          setTimeout(function() {
            if (window.__QS_INVENTORY) window.__QS_INVENTORY.openEditProduct(productId);
            setTimeout(function() {
              const priceEl = $('invPrice');
              if (priceEl && price) { priceEl.value = price; priceEl.focus(); priceEl.select(); }
            }, 220);
          }, 120);
        }
      }, 120);
    });

    return wrap;
  }


  
  // ── SECURITY: All copilot keys MUST include authenticated user ID.
  // Never fall back to a shared/generic key — if user is unknown, return null
  // and callers must treat null as "no storage available."
  // This prevents cross-account AI session leakage.

  // ─── §15a  Copilot Session & Memory ──────────────────────────────────────
  function _copilotUserId() {
    // currentUser is the authoritative auth source set by handleAuthUser.
    // Do NOT fall back to localStorage or any cached value here.
    return (currentUser && typeof currentUser.id === 'string' && currentUser.id) ? currentUser.id : null;
  }

  function _copilotDailyQuestionKey() {
    const uid = _copilotUserId();
    if (!uid) return null; // no auth — no storage
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return 'qs_copilot_question_v2_' + uid + '_' + y + '-' + m + '-' + day;
  }

  function _copilotHasUsedQuestionToday() {
    try {
      const k = _copilotDailyQuestionKey();
      if (!k) return false;
      return localStorage.getItem(k) === '1';
    } catch (_) {
      return false;
    }
  }

  function _copilotMarkQuestionUsed() {
    try {
      const k = _copilotDailyQuestionKey();
      if (!k) return;
      localStorage.setItem(k, '1');
    } catch (_) {}
  }

  // ── Session persistence helpers (store today's full conversation) ─────────
  function _copilotSessionKey() {
    const uid = _copilotUserId();
    if (!uid) return null; // no auth — no storage
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return 'qs_copilot_session_v2_' + uid + '_' + y + '-' + m + '-' + day;
  }

  // ── Merchant memory: persistent cross-day identity store (per user) ───────
  // Stores what the AI has learned about this merchant across sessions.
  // Keyed by user ID — never shared, never migrated across accounts.
  function _merchantMemoryKey() {
    const uid = _copilotUserId();
    if (!uid) return null;
    return 'qs_merchant_memory_v1_' + uid;
  }

  function _getMerchantMemory() {
    try {
      const k = _merchantMemoryKey();
      if (!k) return null;
      const raw = localStorage.getItem(k);
      if (!raw) return null;
      const data = JSON.parse(raw);
      // Ownership check: stored uid must match current user
      if (!data || data._uid !== _copilotUserId()) return null;
      return data;
    } catch (_) { return null; }
  }

  function _saveMerchantMemory(patch) {
    try {
      const k = _merchantMemoryKey();
      if (!k) return;
      const uid = _copilotUserId();
      const existing = _getMerchantMemory() || {
        _uid: uid, _v: 1,
        storeCategory: null,
        heroProduct: null,
        merchantGoal: null,
        recurringTheme: null,
        lastReplySummary: null,
        sessionCount: 0,
        updatedAt: null,
      };
      const merged = Object.assign({}, existing, patch, { _uid: uid, updatedAt: new Date().toISOString() });
      localStorage.setItem(k, JSON.stringify(merged));
    } catch (_) {}
  }

  // Extract learnings from a completed merchant reply + followup pair.
  // Called after a successful followup to update long-term memory.
  function _updateMerchantMemoryFromSession(ctx, userReply, questionText) {
    try {
      const mem = _getMerchantMemory() || {};
      const count = (typeof mem.sessionCount === 'number' ? mem.sessionCount : 0) + 1;

      // Infer store category from top product if not yet known
      let storeCategory = mem.storeCategory;
      if (!storeCategory && ctx && ctx.promoted && ctx.promoted[0]) {
        const cat = _safeStr((ctx.promoted[0] || {}).category, '');
        if (cat) storeCategory = cat;
      }

      // Hero product: who is the current star?
      let heroProduct = mem.heroProduct;
      if (ctx && ctx.heroName && ctx.heroName !== 'Choose a hero product') {
        heroProduct = ctx.heroName;
      }

      // Extract what the merchant said about their direction
      const reply = _safeStr(userReply, '').slice(0, 200);
      const question = _safeStr(questionText, '').slice(0, 150);

      _saveMerchantMemory({
        storeCategory: storeCategory || mem.storeCategory,
        heroProduct: heroProduct || mem.heroProduct,
        lastReplySummary: reply ? (question + ' → ' + reply) : mem.lastReplySummary,
        sessionCount: count,
      });
    } catch (_) {}
  }

  // Build the memory context block for injection into prompts.
  // Returns empty string if no memory exists (first-time users).
  function _buildMemoryContext() {
    const mem = _getMerchantMemory();
    if (!mem) return '';
    const lines = [];
    if (mem.heroProduct) lines.push('Known hero product: ' + mem.heroProduct);
    if (mem.storeCategory) lines.push('Primary store category: ' + mem.storeCategory);
    if (mem.lastReplySummary) lines.push('Last session: merchant said "' + mem.lastReplySummary + '"');
    if (typeof mem.sessionCount === 'number' && mem.sessionCount > 1) {
      lines.push('This merchant has used Growth Copilot ' + mem.sessionCount + ' times before.');
    }
    if (!lines.length) return '';
    return 'MERCHANT MEMORY (from previous sessions):\n' + lines.join('\n');
  }

  // Returns {v,insight,userReply,followup} or null if nothing stored today.
  function _copilotGetSession() {
    try {
      const k = _copilotSessionKey();
      if (!k) return null; // no authenticated user — refuse storage access
      const raw = localStorage.getItem(k);
      if (!raw) return null;
      const data = JSON.parse(raw);
      if (data && data.v === 1 && typeof data.insight === 'string' && data.insight) return data;
      return null;
    } catch (_) { return null; }
  }

  // Merge patch into today's stored session (creates it if absent).
  function _copilotSaveSession(patch) {
    try {
      const k = _copilotSessionKey();
      if (!k) return; // no authenticated user — refuse storage write
      const existing = _copilotGetSession() || { v: 1, insight: null, userReply: null, followup: null };
      const merged = Object.assign({}, existing, patch);
      localStorage.setItem(k, JSON.stringify(merged));
    } catch (_) {}
  }

  function _copilotExtractQuestion(rawText) {
    const text = _safeStr(rawText);
    const m = text.match(/(?:^|\n)\s*QUESTION\s*[:：\-–—]\s*([^\n]+)/i);
    if (m && m[1]) return m[1].trim();
    const lines = text.split(/\n+/).map(function(line) { return line.trim(); }).filter(Boolean);
    if (!lines.length) return '';
    return lines[lines.length - 1].replace(/^[#>*\-•\s]+/, '').trim();
  }

  function _buildCopilotSnapshot(sig, growth) {
    const safeSig = sig || {};
    const s = safeSig.s || {};
    const restockAlerts = Array.isArray(safeSig.restockAlerts) ? safeSig.restockAlerts : [];
    const profitLeaks = Array.isArray(safeSig.profitLeaks) ? safeSig.profitLeaks : [];
    const cashTraps = Array.isArray(safeSig.cashTraps) ? safeSig.cashTraps : [];
    const priceOpps = Array.isArray(safeSig.priceOpps) ? safeSig.priceOpps : [];
    const trendPct = safeSig.trendPct;

    const products = Array.isArray(s.products) ? s.products : [];
    const promoted = (growth && Array.isArray(growth.promote)) ? growth.promote : [];
    const fixes = (growth && Array.isArray(growth.fixNow)) ? growth.fixNow : [];

    const topProducts = (promoted.length ? promoted : products.slice(0, 3)).map(function(p, idx) {
      return (idx + 1) + '. ' + _safeStr(p.name, 'Untitled product') +
        ' | stock:' + (Number(p.qty) || 0) +
        ' | category:' + _safeStr(p.category, 'none') +
        ' | image:' + ((p.image || p.image2) ? 'yes' : 'no') +
        ' | desc:' + (_safeStr(p.description).length >= 24 ? 'yes' : 'no') +
        ' | hook:' + (growth && growth.contentHookForProduct ? growth.contentHookForProduct(p) : 'n/a');
    }).join('\n');

    const fixLines = (fixes.length ? fixes : products.map(function(p) { return { product: p, score: 0, missing: ['listing'] }; }).slice(0, 3)).map(function(item, idx) {
      const p = item.product || {};
      return (idx + 1) + '. ' + _safeStr(p.name, 'Untitled product') +
        ' | missing:' + (Array.isArray(item.missing) ? item.missing.join(', ') : 'listing') +
        ' | score:' + (typeof item.score === 'number' ? item.score : 0) + '/100';
    }).join('\n');

    const alerts = [
      restockAlerts.length ? restockAlerts.length + ' products are low or out of stock' : '',
      profitLeaks.length ? profitLeaks.length + ' products are selling with weak margin' : '',
      cashTraps.length ? cashTraps.length + ' products are tying up cash' : '',
      priceOpps.length ? priceOpps.length + ' fast movers can likely take a higher price test' : '',
    ].filter(Boolean).join('\n');

    const promoteLines = promoted.slice(0, 3).map(function(p, i) {
      return (i + 1) + '. ' + _safeStr(p.name) + ' | ' + p.qty + ' in stock' +
        (p.price ? ' | ₦' + Number(p.price).toLocaleString() : '') +
        ' | content angle: ' + growth.contentHookForProduct(p);
    }).join('\n');

    const snapshot = [
      'QuickShop merchant in Nigeria. Currency: NGN.',
      products.length === 0
        ? 'STORE STATUS: Brand new — zero products added yet. This merchant needs onboarding guidance, not market analysis. Focus entirely on what to do first: add products, write descriptions, set prices, upload photos. Be direct and practical.'
        : 'Goal: improve visibility, conversion, trust, and social reach; do not repeat raw metrics.',
      'Sales trend: ' + (trendPct !== null ? (trendPct >= 0 ? '+' : '') + Number(trendPct).toFixed(0) + '%' : 'n/a') + ' vs previous 7 days.',
      products.length > 0 ? ('Operational context: ' + (restockAlerts.length ? restockAlerts.length + ' low-stock issue(s).' : 'No urgent stockouts.') + ' ' + (profitLeaks.length ? profitLeaks.length + ' margin issue(s).' : 'No serious margin leak.') +
        ' ' + (fixes.length ? fixes.length + ' listing issue(s) need attention.' : 'Listings are reasonably complete.')) : '',
      products.length > 0 ? ('Products to feature:\n' + topProducts) : '',
      products.length > 0 ? ('Products to fix:\n' + fixLines) : '',
      products.length > 0 && promoteLines ? ('Products ready to promote (with suggested content angle):\n' + promoteLines) : '',
      products.length > 0 && alerts ? ('Alerts:\n' + alerts) : products.length > 0 ? 'Alerts: none.' : '',
    ].filter(Boolean).join('\n');

    return {
      snapshot: snapshot,
      products: products,
      promoted: promoted,
      fixes: fixes,
      topProducts: topProducts,
      fixLines: fixLines,
      alerts: alerts,
      restockAlerts: restockAlerts,
      profitLeaks: profitLeaks,
      cashTraps: cashTraps,
      priceOpps: priceOpps,
      trendPct: trendPct,
      heroName: _safeStr((promoted[0] || growth.bestSeller || {}).name, 'Choose a hero product'),
    };
  }

  function _renderGrowthCopilotNarrative(narrativeZone, rawText, growth, sig, session) {
    narrativeZone.innerHTML = '';
    narrativeZone.style.cssText = 'display:block;';

    const text = _safeStr(rawText);

    // ── Inject dot-bounce animation once ────────────────────────────────────
    if (!document.getElementById('qs-chat-anim')) {
      const st = document.createElement('style');
      st.id = 'qs-chat-anim';
      st.textContent = [
        '@keyframes qsDotBounce{',
        '0%,80%,100%{transform:translateY(0);opacity:0.35}',
        '40%{transform:translateY(-5px);opacity:1}',
        '}',
      ].join('');
      document.head.appendChild(st);
    }

    // ── Thread container ─────────────────────────────────────────────────────
    const thread = document.createElement('div');
    thread.id = 'qs-copilot-thread';
    thread.style.cssText = 'display:flex;flex-direction:column;gap:12px;padding-bottom:4px;';
    narrativeZone.appendChild(thread);
    narrativeZone.__qsCopilotThread = thread;

    // ── Avatar factory ───────────────────────────────────────────────────────
    function _aiAvatar() {
      const av = document.createElement('div');
      av.style.cssText = [
        'width:30px;height:30px;min-width:30px;border-radius:8px;flex-shrink:0;margin-top:2px;',
        'background:linear-gradient(135deg,var(--brand),var(--brand-hover));',
        'display:flex;align-items:center;justify-content:center;',
        'box-shadow:var(--shadow-indigo);',
      ].join('');
      const svg = document.createElementNS('http://www.w3.org/2000/svg','svg');
      svg.setAttribute('width','15'); svg.setAttribute('height','15');
      svg.setAttribute('viewBox','0 0 24 24'); svg.setAttribute('fill','none');
      svg.setAttribute('stroke','#fff'); svg.setAttribute('stroke-width','2');
      svg.setAttribute('stroke-linecap','round'); svg.setAttribute('stroke-linejoin','round');
      svg.innerHTML = '<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.68 13.39a2 2 0 0 0 2 1.61h9.72a2 2 0 0 0 2-1.61L23 6H6"/><line x1="12" y1="11" x2="12" y2="15"/><line x1="10" y1="13" x2="14" y2="13"/>';
      av.appendChild(svg);
      return av;
    }

    function _userAvatar() {
      const av = document.createElement('div');
      av.style.cssText = 'width:28px;height:28px;border-radius:50%;flex-shrink:0;overflow:hidden;margin-top:2px;';
      const avatarUrl = state && state._avatarUrl;
      if (avatarUrl) {
        const img = document.createElement('img');
        img.src = escapeHtml(avatarUrl);
        img.alt = 'You';
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;';
        img.onerror = function() {
          av.removeChild(img);
          av.style.cssText += 'background:linear-gradient(135deg,var(--brand),var(--brand-hover));display:flex;align-items:center;justify-content:center;font-size:13px;color:#fff;font-weight:700;';
          av.textContent = 'Y';
        };
        av.appendChild(img);
      } else {
        av.style.cssText += 'background:var(--brand-glow);border:1px solid var(--accent-primary);display:flex;align-items:center;justify-content:center;';
        const icon = document.createElement('svg');
        icon.setAttribute('width','14'); icon.setAttribute('height','14'); icon.setAttribute('viewBox','0 0 24 24');
        icon.setAttribute('fill','none'); icon.setAttribute('stroke','var(--brand-text)'); icon.setAttribute('stroke-width','2');
        icon.innerHTML = '<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>';
        av.appendChild(icon);
      }
      return av;
    }

    // ── Append AI prose bubble ───────────────────────────────────────────────
    function _appendAiBubble(content) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;';
      row.appendChild(_aiAvatar());
      const bubble = document.createElement('div');
      bubble.style.cssText = [
        'flex:1;min-width:0;',
        'background:var(--card-glass);border:1px solid var(--border-glass);',
        'border-radius:4px 18px 18px 18px;padding:14px 16px;',
        'font-size:14px;color:var(--text-primary);line-height:1.78;',
        'box-shadow:var(--shadow-soft);',
      ].join('');
      // Split by newlines first, then further split dense paragraphs at sentence
      // boundaries so each sentence is its own <p> (handles Gemini single-block output).
      var rawChunks = String(content).split(/\n+/).map(function(p){ return p.trim(); }).filter(Boolean);
      var paras = [];
      rawChunks.forEach(function(chunk) {
        var parts = chunk.replace(/([.!])\s+([A-Z])/g, '$1\n$2').split('\n').map(function(s){ return s.trim(); }).filter(Boolean);
        paras = paras.concat(parts);
      });
      var isLastQuestion = paras.length > 0 && paras[paras.length - 1].endsWith('?');
      paras.forEach(function(para, i) {
        var isQuestion = (i === paras.length - 1) && isLastQuestion && paras.length > 1;
        var p = document.createElement('p');
        if (isQuestion) {
          p.style.cssText = 'margin:12px 0 0;padding-top:11px;border-top:1px solid var(--border-glass);font-weight:600;color:var(--text-primary);';
        } else {
          p.style.margin = i < paras.length - 1 ? '0 0 10px' : '0';
        }
        p.textContent = para;
        bubble.appendChild(p);
      });
      row.appendChild(bubble);
      thread.appendChild(row);
      return row;
    }

    // ── Append user reply bubble ─────────────────────────────────────────────
    function _appendUserBubble(content) {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;justify-content:flex-end;align-items:flex-end;gap:8px;';
      const bubble = document.createElement('div');
      bubble.style.cssText = [
        'max-width:82%;',
        'background:var(--brand);',
        'border-radius:18px 4px 18px 18px;padding:12px 15px;',
        'font-size:14px;color:#fff;line-height:1.7;',
        'box-shadow:var(--shadow-indigo);',
      ].join('');
      bubble.textContent = content;
      row.appendChild(bubble);
      row.appendChild(_userAvatar());
      thread.appendChild(row);
      return row;
    }

    // ── Append thinking dots bubble ──────────────────────────────────────────
    function _appendThinkingBubble() {
      const row = document.createElement('div');
      row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;';
      row.appendChild(_aiAvatar());
      const bubble = document.createElement('div');
      bubble.style.cssText = [
        'background:var(--card-glass);border:1px solid var(--border-glass);',
        'border-radius:4px 18px 18px 18px;padding:14px 18px;',
        'display:flex;align-items:center;gap:5px;',
      ].join('');
      [0, 0.18, 0.36].forEach(function(delay) {
        const dot = document.createElement('span');
        dot.style.cssText = [
          'display:inline-block;width:7px;height:7px;border-radius:50%;',
          'background:var(--brand);',
          'animation:qsDotBounce 1.1s ease-in-out infinite;',
          'animation-delay:' + delay + 's;',
        ].join('');
        bubble.appendChild(dot);
      });
      row.appendChild(bubble);
      thread.appendChild(row);
      return row;
    }

    // Store helpers on narrativeZone so _runGeminiFollowup can access them
    narrativeZone.__qsAppendAiBubble       = _appendAiBubble;
    narrativeZone.__qsAppendUserBubble     = _appendUserBubble;
    narrativeZone.__qsAppendThinkingBubble = _appendThinkingBubble;

    // ── Render initial AI message ────────────────────────────────────────────
    // Strip any leaked section labels (VERDICT:, WHY IT MATTERS:, etc.)
    const cleanText = text
      .replace(/^\s*(VERDICT|WHY IT MATTERS|WHAT TO DO TODAY|WHAT TO POST|QUESTION)\s*[:：\-–—]\s*/gim, '')
      .replace(/^\s*#+\s*/gm, '')
      .trim();

    _appendAiBubble(cleanText);

    // Store insight text so the follow-up prompt has full context
    narrativeZone.__qsCopilotInsight = cleanText;

    // Restore stored thread (user reply + AI follow-up) if page was refreshed
    if (session && session.userReply) {
      _appendUserBubble(session.userReply);
      if (session.followup) {
        _appendAiBubble(session.followup);
      }
    }

    // Extract the question text for follow-up prompt context
    const questionText = _copilotExtractQuestion(text) || 'What should this store become known for?';
    narrativeZone.__qsCopilotQuestion = questionText;

    // ── Composer ─────────────────────────────────────────────────────────────
    // Locked if the daily gate is set OR if the stored session already has a reply
    const locked = _copilotHasUsedQuestionToday() || !!(session && session.userReply);
    const composer = document.createElement('div');
    composer.style.cssText = 'margin-top:16px;border-top:1px solid var(--border-glass);padding-top:14px;';

    if (locked) {
      const lockRow = document.createElement('div');
      lockRow.style.cssText = [
        'text-align:center;font-size:12px;color:var(--text-muted);',
        'padding:8px 0 2px;letter-spacing:0.1px;',
      ].join('');
      lockRow.textContent = '\u2713  You replied today. Come back tomorrow for the next question.';
      composer.appendChild(lockRow);
    } else {
      const inputRow = document.createElement('div');
      inputRow.style.cssText = 'display:flex;align-items:flex-end;gap:9px;';

      const reply = document.createElement('textarea');
      reply.rows = 1;
      reply.maxLength = 220;
      reply.placeholder = 'Reply with one sentence\u2026';
      reply.style.cssText = [
        'flex:1;resize:none;box-sizing:border-box;overflow:hidden;',
        'background:var(--card-glass);border:1px solid var(--border-glass);',
        'border-radius:14px;padding:11px 14px;color:var(--text-primary);font-size:14px;line-height:1.55;',
        'outline:none;min-height:44px;max-height:108px;',
        'transition:border-color 0.15s;caret-color:var(--brand-text);',
      ].join('');

      reply.addEventListener('input', function() {
        reply.style.height = 'auto';
        reply.style.height = Math.min(reply.scrollHeight, 108) + 'px';
      });
      reply.addEventListener('focus', function() {
        reply.style.borderColor = 'var(--accent-primary)';
      });
      reply.addEventListener('blur', function() {
        reply.style.borderColor = 'var(--border-glass)';
      });

      const sendBtn = document.createElement('button');
      sendBtn.type = 'button';
      sendBtn.style.cssText = [
        'width:42px;height:42px;border-radius:13px;border:0;flex-shrink:0;',
        'background:linear-gradient(135deg,var(--brand),var(--brand-hover));color:#fff;',
        'cursor:pointer;display:flex;align-items:center;justify-content:center;',
        'box-shadow:var(--shadow-indigo);',
        'transition:opacity 0.15s;',
      ].join('');
      sendBtn.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>';

      const _send = function() {
        if (_copilotHasUsedQuestionToday()) {
          toast('Come back tomorrow for a fresh question.', 'info');
          return;
        }
        const answer = _safeStr(reply.value).trim();
        if (!answer) { toast('Reply with one short sentence.', 'info'); reply.focus(); return; }
        reply.disabled = true;
        sendBtn.disabled = true;
        sendBtn.style.opacity = '0.45';
        _runGeminiFollowup(sig, narrativeZone, growth, answer, questionText, composer, reply, sendBtn, null);
      };

      sendBtn.addEventListener('click', _send);
      reply.addEventListener('keydown', function(e) {
        if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); _send(); }
      });

      const hint = document.createElement('div');
      hint.style.cssText = [
        'font-size:11px;color:var(--text-muted);',
        'margin-top:7px;text-align:center;letter-spacing:0.1px;',
      ].join('');
      hint.textContent = 'One reply \u00b7 resets tomorrow';

      inputRow.appendChild(reply);
      inputRow.appendChild(sendBtn);
      composer.appendChild(inputRow);
      composer.appendChild(hint);
    }

    narrativeZone.appendChild(composer);
    narrativeZone.__qsCopilotComposer = composer;
  }

  // ── COPILOT OVERLAY — card that stacks on top of the insight view ─────────
  function _openCopilotOverlay(sig, growth) {
    var overlay = document.getElementById('qs-copilot-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'qs-copilot-overlay';

      // Header
      var hdr = document.createElement('div');
      hdr.className = 'insight-fullscreen-header';

      var backBtn = document.createElement('button');
      backBtn.className = 'insight-back-btn';
      backBtn.setAttribute('aria-label', 'Back to insights');
      backBtn.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>';
      backBtn.addEventListener('click', function() {
        overlay.classList.add('closing');
        // ── Ghost-click shield ────────────────────────────────────────────
        // Mobile browsers emit a synthetic click ~300ms after a touchend.
        // Once the overlay hides (220ms), that ghost click lands on whatever
        // is at the same screen position — which is the insight's close button.
        // Block pointer events on that button for 420ms so it can't fire.
        var insightCloseBtn = document.getElementById('closeInventoryInsightBtn');
        if (insightCloseBtn) {
          insightCloseBtn.style.pointerEvents = 'none';
          setTimeout(function() { insightCloseBtn.style.pointerEvents = ''; }, 420);
        }
        setTimeout(function() {
          overlay.style.display = 'none';
          overlay.classList.remove('closing');
        }, 220);
      });

      var brand = document.createElement('div');
      brand.className = 'insight-header-brand';

      var logoWrap = document.createElement('div');
      logoWrap.className = 'insight-qs-logo-wrap';
      var logoImg = document.createElement('img');
      logoImg.src = '/pwa-192.png';
      logoImg.alt = 'QuickShop';
      logoImg.style.cssText = 'width:22px;height:22px;object-fit:contain;border-radius:5px;display:block;';
      logoWrap.appendChild(logoImg);

      var titleBlock = document.createElement('div');
      var titleEl = document.createElement('div');
      titleEl.className = 'insight-header-title';
      titleEl.textContent = 'Growth Copilot';
      var subEl = document.createElement('div');
      subEl.className = 'insight-header-sub';
      subEl.textContent = 'Powered by QuickShop AI';
      titleBlock.appendChild(titleEl);
      titleBlock.appendChild(subEl);

      brand.appendChild(logoWrap);
      brand.appendChild(titleBlock);

      var spacer = document.createElement('div');
      spacer.className = 'insight-header-spacer';

      hdr.appendChild(backBtn);
      hdr.appendChild(brand);
      hdr.appendChild(spacer);

      var chatZone = document.createElement('div');
      chatZone.id = 'qs-copilot-chat-zone';

      overlay.appendChild(hdr);
      overlay.appendChild(chatZone);
      document.body.appendChild(overlay);
    }

    overlay.style.display = 'flex';
    overlay.classList.remove('closing');

    var chatZone = document.getElementById('qs-copilot-chat-zone');
    if (!chatZone) return;

    if (!window.__QS_GEMINI_KEY) {
      chatZone.innerHTML = '';
      var setupCard = document.createElement('div');
      setupCard.style.cssText = [
        'background:var(--card-glass);border:1px solid var(--border-glass);',
        'border-radius:16px;padding:18px;margin:16px 0;',
      ].join('');
      var steps = [
        { icon: '1.', text: 'Create a Gemini API key in Google AI Studio.' },
        { icon: '2.', text: 'Add it as GEMINI_API_KEY in your hosting environment.' },
        { icon: '3.', text: 'Redeploy and refresh the app.' },
        { icon: '4.', text: 'Growth Copilot will start turning your data into storefront guidance.' },
      ];
      var setupHdr = document.createElement('div');
      setupHdr.style.cssText = 'font-size:14px;font-weight:700;color:#a78bfa;margin-bottom:12px;';
      setupHdr.textContent = 'Enable Growth Copilot Chat';
      setupCard.appendChild(setupHdr);
      steps.forEach(function(step) {
        var row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:flex-start;gap:10px;margin-bottom:8px;';
        var ic = document.createElement('span');
        ic.style.cssText = 'font-weight:700;color:var(--brand-text);flex-shrink:0;';
        ic.textContent = step.icon;
        var tx = document.createElement('span');
        tx.style.cssText = 'font-size:13px;color:var(--text-secondary);line-height:1.5;';
        tx.textContent = step.text;
        row.appendChild(ic); row.appendChild(tx);
        setupCard.appendChild(row);
      });
      var note = document.createElement('div');
      note.style.cssText = 'font-size:11.5px;color:var(--text-muted);margin-top:10px;line-height:1.5;';
      note.textContent = 'The local growth cards still work even without AI.';
      setupCard.appendChild(note);
      chatZone.appendChild(setupCard);
      return;
    }

    _runGeminiInsight(sig, chatZone, growth);
  }


  // ── GEMINI LAYER (Layer 2) ────────────────────────────────────────────────
  // Builds a ~400-token business snapshot and calls Gemini 2.0 Flash.
  // Free tier: 15 req/min, 1M tokens/day. More than enough for this use case.

  // ─── §15b  Gemini AI Layer ────────────────────────────────────────────────
  async function _runGeminiInsight(sig, narrativeZone, growth) {
    const key = window.__QS_GEMINI_KEY;
    if (!key || key === 'YOUR_GEMINI_API_KEY') {
      toast('Growth Copilot key not configured. Add GEMINI_API_KEY to your hosting env.', 'error');
      return;
    }

    // ── Cache-first: restore today's session without an API call ─────────────
    const stored = _copilotGetSession();
    if (stored && stored.insight) {
      narrativeZone.style.display = 'block';
      narrativeZone.innerHTML = '';
      _renderGrowthCopilotNarrative(narrativeZone, stored.insight, growth, sig, stored);
      const aiBtn = document.getElementById('qs-ask-ai-btn');
      if (aiBtn) {
        aiBtn.disabled = false;
        aiBtn.style.opacity = '1';
        const lbl = aiBtn.querySelector('span:last-child');
        if (lbl) lbl.textContent = 'Refresh Chat';
      }
      return;
    }

    // ── No stored session — call Gemini for today's fresh insight ─────────────
    const aiBtn = document.getElementById('qs-ask-ai-btn');
    if (aiBtn) {
      aiBtn.disabled = true;
      aiBtn.style.opacity = '0.6';
      const lbl = aiBtn.querySelector('span:last-child');
      if (lbl) lbl.textContent = 'Thinking like a growth coach\u2026';
    }

    narrativeZone.style.display = 'block';
    narrativeZone.innerHTML = '';
    const skel = document.createElement('div');
    skel.style.cssText = [
      'background:var(--card-glass);border:1px solid var(--border-glass);',
      'border-radius:16px;padding:20px 18px;',
    ].join('');
    const skelLbl = document.createElement('div');
    skelLbl.style.cssText = 'font-size:11px;font-weight:700;color:var(--brand-text);letter-spacing:0.5px;text-transform:uppercase;margin-bottom:12px;opacity:0.7;';
    skelLbl.textContent = '\u2728 Growth Copilot is thinking\u2026';
    [92, 78, 88, 66, 82].forEach(function(w) {
      const l = document.createElement('div');
      l.style.cssText = 'height:12px;border-radius:6px;background:var(--border-glass);margin-bottom:8px;width:' + w + '%;';
      skel.appendChild(l);
    });
    skel.appendChild(skelLbl);
    narrativeZone.appendChild(skel);

    const ctx = _buildCopilotSnapshot(sig, growth);
    const snapshot = ctx.snapshot;

    const prompt = [
      'You are QuickShop Growth Copilot.',
      'You are NOT an analytics narrator. The merchant already sees the numbers in the insight panel.',
      'Your job: read what the numbers mean, spot what they miss, and tell the merchant exactly what to do.',
      'Sound like a sharp Nigerian commerce strategist — direct, practical, occasionally surprising.',
      '',
      'RULES:',
      '- Never repeat raw metrics or restate what the insight panel already shows.',
      '- No markdown bullets, tables, numbering, headers, or code fences.',
      '- Mention product names only when strategically necessary.',
      '- Do not give generic marketing advice.',
      '- Be confident and specific. Generic = useless.',
      '',
      'RESPONSE FORMAT — natural prose, this exact structure:',
      '',
      'Paragraph 1 — Strategic read (2-3 sentences):',
      'Open with one sharp sentence: your honest verdict on what is actually happening in this store.',
      'Follow with the hidden pattern or risk the merchant has not noticed.',
      'Then the single highest-leverage operational or positioning move they should make.',
      '',
      'Paragraph 2 — Promote these (2-3 sentences):',
      'Based on the products ready to promote in the snapshot, tell the merchant which product to lead with and exactly how to present it — specific to what the product actually is.',
      'Then name the follow-up product and the angle for it.',
      'One sentence on where to post or how to sequence the content this week.',
      '',
      'Final line — one focused question the merchant should answer today. Nothing else on that line.',
      '',
      'Total response: 5-7 sentences. No greetings, no sign-offs, no encouragement padding.',
      '',
      'SNAPSHOT:',
      snapshot,
      _buildMemoryContext() ? ('\n' + _buildMemoryContext()) : '',
    ].join('\n');

    try {
      const res = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=' + key,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.55, maxOutputTokens: 900 }
          })
        }
      );
      if (!res.ok) {
        const errBody = await res.text().catch(function(){ return ''; });
        throw new Error('Gemini HTTP ' + res.status + ': ' + errBody.slice(0, 120));
      }
      const data = await res.json();
      const text = (data.candidates &&
                    data.candidates[0] &&
                    data.candidates[0].content &&
                    data.candidates[0].content.parts &&
                    data.candidates[0].content.parts[0] &&
                    data.candidates[0].content.parts[0].text) || '';
      if (!text) throw new Error('Empty response from Gemini');

      // Save today's insight — subsequent panel opens restore from here, no API call
      _copilotSaveSession({ v: 1, insight: text, userReply: null, followup: null });

      _renderGrowthCopilotNarrative(narrativeZone, text, growth, sig, null);

      if (aiBtn) {
        aiBtn.disabled = false;
        aiBtn.style.opacity = '1';
        const lbl = aiBtn.querySelector('span:last-child');
        if (lbl) lbl.textContent = 'Refresh Chat';
      }
    } catch (e) {
      errlog('Gemini insight failed', e);
      narrativeZone.innerHTML = '';
      const errCard = document.createElement('div');
      errCard.style.cssText = 'background:rgba(239,68,68,0.07);border:1px solid rgba(239,68,68,0.2);border-radius:14px;padding:16px;';
      const errTxt = document.createElement('div');
      errTxt.style.cssText = 'font-size:13px;color:rgba(255,255,255,0.6);margin-bottom:8px;';
      errTxt.textContent = 'AI analysis failed. The local growth cards above are still accurate.';
      const errDetail = document.createElement('div');
      errDetail.style.cssText = 'font-size:11px;color:rgba(239,68,68,0.7);font-family:monospace;word-break:break-all;line-height:1.5;';
      errDetail.textContent = 'Error: ' + (e && e.message ? e.message : String(e));
      errCard.appendChild(errTxt);
      errCard.appendChild(errDetail);
      narrativeZone.appendChild(errCard);
      if (aiBtn) {
        aiBtn.disabled = false;
        aiBtn.style.opacity = '1';
        const lbl = aiBtn.querySelector('span:last-child');
        if (lbl) lbl.textContent = 'Try Again';
      }
      toast('AI analysis failed \u2014 check your Gemini key or connection.', 'error');
    }
  }

  async function _runGeminiFollowup(sig, narrativeZone, growth, userReply, questionText, composer, replyEl, sendBtn, statusEl) {
    const key = window.__QS_GEMINI_KEY;
    if (!key || key === 'YOUR_GEMINI_API_KEY') {
      toast('Growth Copilot key not configured. Add GEMINI_API_KEY to your hosting env.', 'error');
      if (replyEl) replyEl.disabled = false;
      if (sendBtn) { sendBtn.disabled = false; sendBtn.style.opacity = '1'; }
      return;
    }

    const thread         = narrativeZone.__qsCopilotThread;
    const appendUser     = narrativeZone.__qsAppendUserBubble;
    const appendAi       = narrativeZone.__qsAppendAiBubble;
    const appendThinking = narrativeZone.__qsAppendThinkingBubble;
    const initialInsight = _safeStr(narrativeZone.__qsCopilotInsight);

    if (!thread || !appendUser || !appendAi || !appendThinking) {
      toast('Follow-up failed — please refresh.', 'error');
      if (replyEl) replyEl.disabled = false;
      if (sendBtn) { sendBtn.disabled = false; sendBtn.style.opacity = '1'; }
      return;
    }

    // Render the merchant's reply as a chat bubble immediately
    appendUser(userReply);

    // Show thinking dots while Gemini works
    const thinkingRow = appendThinking();
    try { thinkingRow.scrollIntoView({ behavior: 'smooth', block: 'end' }); } catch (_) {}

    const ctx = _buildCopilotSnapshot(sig, growth);
    const snapshot = ctx.snapshot;

    // ── Smart follow-up prompt ────────────────────────────────────────────────
    // Intent-classification model: AI reads what the merchant ACTUALLY said
    // and responds to that — not to what it expected them to say.
    const prompt = [
      'You are QuickShop Growth Copilot giving a follow-up to a Nigerian merchant.',
      '',
      'WHAT YOU TOLD THEM TODAY:',
      initialInsight || '(initial insight not available)',
      '',
      'YOUR QUESTION:',
      questionText,
      '',
      'THE MERCHANT SAID:',
      userReply,
      '',
      '═══ YOUR JOB ═══',
      '',
      'Internally determine the merchant reply type — DO NOT write this determination in your response.',
      'Check in this order and stop at the first match:',
      'TYPE E — they asked YOU a direct question seeking information/explanation that is NOT simply answering YOUR QUESTION above (e.g. "why are my sales down", "what price should I use", "how do I fix my bio"). A message with its own question is TYPE E even if it also loosely relates to the earlier topic.',
      'TYPE A — they made a specific request (post, caption, tweet, WhatsApp status, example, idea, template).',
      'TYPE B — they gave a real answer that directly responds to YOUR QUESTION above, about their store, product, or direction.',
      'TYPE C — they were vague or unhelpful (I do not know, not sure, you tell me).',
      'TYPE D — they pushed back or redirected to a different concern, without asking a direct question.',
      '',
      'TYPE E — Direct question:',
      'Answer their actual question directly and specifically, using the merchant snapshot for concrete detail. 2-4 sentences.',
      'Do not redirect back to YOUR QUESTION and do not treat this as if it answered what you asked — it did not.',
      '',
      'TYPE A — Specific request:',
      'Write the actual ready-to-copy post/caption text. Keep it under 55 words. Make it feel real, not corporate.',
      'Label it clearly on its own line, e.g. "WhatsApp Status:" or "Try this on Instagram:".',
      'After the post, write ONE sentence of strategic context explaining why this angle works.',
      '',
      'TYPE B — Real answer:',
      'Synthesize what they said into ONE concrete next action. 2-3 sentences.',
      'Do not summarize what they said back at them. Move forward.',
      '',
      'TYPE C — Vague or no answer:',
      'Skip the question. Give them your best judgment as if you know the answer.',
      'Tell them what their store should stand for and what to do about it now. 2-3 sentences.',
      '',
      'TYPE D — Pushback or redirect:',
      'Acknowledge the new direction in one sentence. Then give the sharpest move for where they want to go.',
      '',
      'ALWAYS:',
      '- Use the merchant product names when useful (see snapshot below)',
      '- Sound human, confident, slightly surprising',
      '- No headers, bullets, numbered lists, or markdown',
      '- Do NOT begin your response with any classification label or internal reasoning',
      '- Do NOT ask another question',
      '- Do NOT greet or sign off',
      '- Do NOT repeat what you already said in the initial insight',
      '- Total response: under 5 sentences (or post text + 1 sentence if writing a post)',
      '',
      'MERCHANT SNAPSHOT (for product names and context):',
      snapshot,
      _buildMemoryContext() ? ('\n' + _buildMemoryContext()) : '',
    ].join('\n');

    try {
      const res = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-lite:generateContent?key=' + key,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.5, maxOutputTokens: 450 }
          })
        }
      );
      if (!res.ok) {
        const errBody = await res.text().catch(function(){ return ''; });
        throw new Error('Gemini HTTP ' + res.status + ': ' + errBody.slice(0, 120));
      }
      const data = await res.json();
      const text = (data.candidates &&
                    data.candidates[0] &&
                    data.candidates[0].content &&
                    data.candidates[0].content.parts &&
                    data.candidates[0].content.parts[0] &&
                    data.candidates[0].content.parts[0].text) || '';
      if (!text) throw new Error('Empty response from Gemini');

      if (thinkingRow.parentNode) thinkingRow.remove();

      const followupText = text.trim();
      appendAi(followupText);
      try { thread.lastElementChild.scrollIntoView({ behavior: 'smooth', block: 'end' }); } catch (_) {}

      // Save the complete conversation to localStorage for same-day restore
      _copilotSaveSession({ userReply: userReply, followup: followupText });
      _copilotMarkQuestionUsed();
      // Update persistent cross-day merchant memory from this session
      _updateMerchantMemoryFromSession(ctx, userReply, questionText);

      // Lock the composer
      if (composer) {
        composer.innerHTML = '';
        const lockRow = document.createElement('div');
        lockRow.style.cssText = [
          'text-align:center;font-size:12px;color:rgba(255,255,255,0.3);',
          'padding:10px 0 2px;letter-spacing:0.1px;',
        ].join('');
        lockRow.textContent = '\u2713  Done for today. Come back tomorrow for the next question.';
        composer.appendChild(lockRow);
      }

      const aiBtn = document.getElementById('qs-ask-ai-btn');
      if (aiBtn) {
        const lbl = aiBtn.querySelector('span:last-child');
        if (lbl) lbl.textContent = 'Refresh Chat';
      }

    } catch (e) {
      if (thinkingRow.parentNode) thinkingRow.remove();
      errlog('Gemini follow-up failed', e);

      const errRow = document.createElement('div');
      errRow.style.cssText = 'display:flex;align-items:flex-start;gap:10px;';
      const errBubble = document.createElement('div');
      errBubble.style.cssText = [
        'flex:1;background:rgba(239,68,68,0.07);border:1px solid rgba(239,68,68,0.2);',
        'border-radius:4px 18px 18px 18px;padding:12px 15px;',
        'font-size:13px;color:var(--text-secondary);line-height:1.55;',
      ].join('');
      errBubble.textContent = 'Follow-up failed. Check your connection and try again.';
      errRow.appendChild(errBubble);
      thread.appendChild(errRow);

      if (replyEl) replyEl.disabled = false;
      if (sendBtn) { sendBtn.disabled = false; sendBtn.style.opacity = '1'; }

      toast('Follow-up failed \u2014 check your connection or Gemini key.', 'error');
    }
  }

// ── PUBLIC ENTRY POINT ────────────────────────────────────────────────────

  // ─── §15c  Public Entry Point ─────────────────────────────────────────────
  function generateAdvancedInsights(returnHtml) {
    try {
      const sig = _computeSignals();
      const dom = _buildInsightDom(sig, true);
      if (returnHtml) return dom;
      const aiContent = $('aiContent');
      if (aiContent) { aiContent.innerHTML = ''; aiContent.appendChild(dom); }
    } catch (e) {
      errlog('generateAdvancedInsights failed', e);
      if (returnHtml) {
        const err = document.createElement('div');
        err.style.cssText = 'padding:16px;color:rgba(255,255,255,0.5);font-size:13px;';
        err.textContent = 'Could not load insights right now.';
        return err;
      }
    }
  }

  function initInsightsHandlers() {
    const closeInventoryInsightBtn = $('closeInventoryInsightBtn');
    if (closeInventoryInsightBtn) closeInventoryInsightBtn.addEventListener('click', closeInventoryInsight);

    const insightBtn = $('insightBtn');
    if (insightBtn) {
      insightBtn.addEventListener('click', function () {
        const dom = generateAdvancedInsights(true);
        if (dom) showInventoryInsight(dom);
      });
    }

    const toggleInsightsBtn = $('toggleInsightsBtn');
    if (toggleInsightsBtn) {
      toggleInsightsBtn.addEventListener('click', function () {
        const aiCard = $('aiCard');
        if (!aiCard) return;
        const visible = aiCard.style.display !== 'none' && aiCard.style.display !== '';
        if (visible) {
          aiCard.style.display = 'none';
          toggleInsightsBtn.setAttribute('aria-pressed', 'false');
        } else {
          generateAdvancedInsights();
          aiCard.style.display = 'block';
          toggleInsightsBtn.setAttribute('aria-pressed', 'true');
        }
      });
    }

    const refreshInsightsBtn = $('refreshInsights');
    if (refreshInsightsBtn) {
      refreshInsightsBtn.addEventListener('click', function () {
        generateAdvancedInsights();
        toast('Insights refreshed', 'info', 1500);
      });
    }
  }


  // ═══════════════════════════════════════════════════════════════════════════
  // §16  SEARCH & THEME
  // ═══════════════════════════════════════════════════════════════════════════
  function initSearchHandler() {
    const headerSearch = $('headerSearchInput');
    if (headerSearch) {
      headerSearch.addEventListener('input', function() {
        const currentView = document.querySelector('.panel.active')?.id;
        if (currentView === 'inventoryPanel') renderInventory();
        else if (currentView === 'homePanel') scheduleRenderProducts();
      });
    }
  }

  function initToggleAddFormHandler() {
    // Moved to inventory.js — called via initAll()
  }

  function initThemeToggle() {
    const currentTheme = localStorage.getItem('qs_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', currentTheme);
  }

  function toggleTheme() {
    const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';
    const newTheme = currentTheme === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', newTheme);
    localStorage.setItem('qs_theme', newTheme);
    document.querySelectorAll('.qs-theme-toggle-btn').forEach(btn => {
      btn.textContent = newTheme === 'dark' ? '☀️  Light Mode' : '🌙  Dark Mode';
      btn.setAttribute('data-current', newTheme);
    });
    document.querySelectorAll('.qs-theme-sub').forEach(el => {
      el.textContent = 'Currently ' + newTheme + ' mode';
    });
    toast('Switched to ' + newTheme + ' mode', 'info', 1500);
  }

  // Inject settings panel CSS into <head> once — avoids accumulation bug and
  // WebView <style>-in-div reliability issues.
  (function injectSettingsCSS() {
    if (document.getElementById('qs-settings-styles')) return; // already injected
    const s = document.createElement('style');
    s.id = 'qs-settings-styles';
    s.textContent = `

      /* ═══════════════════════════════════════════════════════════════
         SETTINGS PANEL — Redesigned
         Design language: Obsidian Glass · iOS-inspired list rows ·
         Consistent 8-pt spacing grid · Smooth grid-row animations
         All values use the app's existing CSS custom properties.
      ═══════════════════════════════════════════════════════════════ */

      /* ── Panel shell ─────────────────────────────────────────────── */
      #settingsPanel {
        padding: 0 0 calc(var(--nav-h) + 40px + env(safe-area-inset-bottom, 0px)) !important;
        background: var(--bg-obsidian);
      }

      /* ── Sticky profile header ───────────────────────────────────── */
      .qs-sticky-profile {
        position: sticky;
        top: var(--topbar-h);
        z-index: 100;
        background: var(--bg-obsidian);
        margin-left: -12px;
        margin-right: -12px;
        padding: 14px 20px 12px;
        border-bottom: 1px solid var(--border-subtle);
        display: flex;
        align-items: center;
        gap: 14px;
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
      }

      /* Avatar — 52 px, gradient ring, camera pip */
      .qs-sp-avatar {
        position: relative;
        width: 52px; height: 52px;
        border-radius: 50%;
        background: linear-gradient(135deg, var(--brand) 0%, var(--brand-text) 100%);
        display: flex; align-items: center; justify-content: center;
        font-size: 18px; font-weight: 800; color: #fff;
        flex-shrink: 0;
        /* Gradient ring */
        box-shadow: 0 0 0 2px var(--bg-obsidian), 0 0 0 4px var(--accent-primary);
        cursor: pointer;
        transition: box-shadow 0.2s, transform 0.15s;
        -webkit-tap-highlight-color: transparent;
      }
      .qs-sp-avatar:active { transform: scale(0.95); }
      .qs-sp-avatar img {
        width: 100%; height: 100%;
        object-fit: cover; border-radius: 50%;
      }

      /* Camera badge */
      .qs-sp-cam {
        position: absolute;
        bottom: -1px; right: -1px;
        width: 20px; height: 20px;
        background: var(--brand);
        border-radius: 50%;
        border: 2px solid var(--bg-obsidian);
        display: flex; align-items: center; justify-content: center;
        font-size: 9px; line-height: 1;
        pointer-events: none;
        box-shadow: var(--shadow-indigo);
      }
      .qs-sp-uploading { opacity: 0.4; pointer-events: none; }

      /* Name / email text block */
      .qs-sp-info { flex: 1; min-width: 0; }
      .qs-sp-name {
        font-size: 15px;
        font-weight: 800;
        letter-spacing: -0.02em;
        color: var(--text-primary);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        line-height: 1.25;
      }
      .qs-sp-email {
        font-size: 11.5px;
        color: var(--text-muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        margin-top: 3px;
        line-height: 1.3;
      }

      /* Status pill */
      .qs-sp-badge {
        display: inline-flex; align-items: center; gap: 5px;
        border-radius: 100px;
        padding: 4px 10px 4px 8px;
        font-size: 10px; font-weight: 700;
        letter-spacing: 0.02em;
        white-space: nowrap; flex-shrink: 0;
        transition: background 0.4s, border-color 0.4s, color 0.4s;
      }
      .qs-sp-badge.online {
        background: var(--card-glass);
        border: 1px solid var(--border-glass);
        color: var(--brand-text);
      }
      .qs-sp-badge.offline {
        background: rgba(239,68,68,0.10);
        border: 1px solid rgba(239,68,68,0.25);
        color: #ef4444;
      }
      .qs-sp-dot {
        width: 6px; height: 6px;
        border-radius: 50%;
        flex-shrink: 0;
        position: relative;
      }
      .qs-sp-badge.online  .qs-sp-dot { background: var(--brand-text); }
      .qs-sp-badge.offline .qs-sp-dot { background: #ef4444; animation: none; }
      .qs-sp-badge.online .qs-sp-dot::after {
        content: '';
        position: absolute; inset: -3px;
        border-radius: 50%;
        background: var(--brand-glow);
        animation: qs-dot-pulse 2s ease-out infinite;
      }
      @keyframes qs-dot-pulse {
        0%   { transform: scale(0.8); opacity: 0.9; }
        100% { transform: scale(2.4); opacity: 0;   }
      }

      /* ── Settings body (scrollable region below sticky) ──────────── */
      .qs-settings-body {
        padding: 16px 0 0;
        display: flex;
        flex-direction: column;
        gap: 10px;
      }

      /* ── Section card ────────────────────────────────────────────── */
      .qs-s-section {
        background: var(--card-glass);
        border: 1px solid var(--border-glass);
        border-radius: var(--radius);
        overflow: hidden;
        box-shadow: var(--shadow-soft);
      }

      /* Section label — floating above card */
      .qs-s-section-title {
        font-size: 10.5px;
        font-weight: 700;
        letter-spacing: 0.8px;
        text-transform: uppercase;
        color: var(--text-muted);
        padding: 0 4px 8px;
      }

      /* ── List row — the core unit ────────────────────────────────── */
      .qs-s-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        padding: 13px 16px;
        gap: 12px;
        border-bottom: 1px solid var(--border-subtle);
        transition: background 0.12s;
        -webkit-tap-highlight-color: transparent;
      }
      .qs-s-row:last-child { border-bottom: none; }
      .qs-s-row-label {
        font-size: 14px;
        font-weight: 600;
        color: var(--text-primary);
        margin-bottom: 2px;
        line-height: 1.3;
      }
      .qs-s-row-sub {
        font-size: 11.5px;
        color: var(--text-muted);
        line-height: 1.4;
      }

      /* ── Row icon container (left side of action rows) ───────────── */
      .qs-row-icon {
        width: 34px; height: 34px;
        border-radius: 9px;
        display: flex; align-items: center; justify-content: center;
        font-size: 17px;
        flex-shrink: 0;
        background: rgba(255,255,255,0.06);
      }

      /* ── Right chevron SVG ───────────────────────────────────────── */
      .qs-row-chevron {
        color: var(--text-muted);
        opacity: 0.5;
        flex-shrink: 0;
        transition: opacity 0.2s, transform 0.28s cubic-bezier(0.4,0,0.2,1);
      }
      .qs-row-chevron svg { display: block; }

      /* ── Action rows (Edit Account, Edit Store, Share) ───────────── */
      .qs-action-row {
        display: flex;
        flex-direction: column;
      }
      .qs-action-btn {
        display: flex;
        align-items: center;
        gap: 12px;
        padding: 13px 16px;
        background: transparent;
        border: none;
        border-bottom: 1px solid var(--border-subtle);
        color: var(--text-primary);
        font-size: 14px;
        font-weight: 600;
        cursor: pointer;
        text-align: left;
        width: 100%;
        transition: background 0.12s;
        -webkit-tap-highlight-color: transparent;
        position: relative;
      }
      .qs-action-btn:last-child { border-bottom: none; }
      .qs-action-btn:active { background: rgba(255,255,255,0.04); }

      /* Active / expanded state — accent left border */
      .qs-action-btn[aria-expanded="true"] {
        background: var(--brand-glow);
        color: var(--brand-text);
      }
      .qs-action-btn[aria-expanded="true"] .qs-row-chevron {
        opacity: 1;
        transform: rotate(90deg);
        color: var(--brand-text);
      }
      .qs-action-btn[aria-expanded="true"] .qs-row-icon {
        background: var(--brand-glow);
      }

      /* Share button accent variant */
      .qs-action-btn.qs-action-share-btn .qs-row-icon {
        background: var(--brand-glow);
        color: var(--brand-text);
      }
      .qs-action-btn.qs-action-share-btn {
        color: var(--brand-text);
      }

      .qs-action-icon { font-size: 18px; line-height: 1; }
      .qs-action-label { flex: 1; }
      .qs-action-sub {
        font-size: 11px;
        color: var(--text-muted);
        font-weight: 500;
        margin-top: 1px;
      }

      /* ── Drawers — grid-row animation (true height, no max-height hack) */
      .qs-drawer {
        display: grid;
        grid-template-rows: 0fr;
        transition: grid-template-rows 0.32s cubic-bezier(0.4,0,0.2,1);
        border-bottom: 1px solid var(--border-subtle);
      }
      .qs-drawer.open {
        grid-template-rows: 1fr;
      }
      .qs-drawer-inner {
        overflow: hidden;
      }
      .qs-drawer-content {
        padding: 16px 16px 20px;
        display: flex;
        flex-direction: column;
        gap: 14px;
      }

      /* ── Form fields inside drawers ──────────────────────────────── */
      .qs-field-label {
        font-size: 11.5px;
        font-weight: 700;
        letter-spacing: 0.3px;
        color: var(--text-muted);
        text-transform: uppercase;
        margin-bottom: 6px;
      }
      .qs-field-sub {
        font-size: 11px;
        color: var(--text-muted);
        margin-bottom: 6px;
        line-height: 1.5;
      }
      .qs-input {
        width: 100%;
        box-sizing: border-box;
        background: var(--bg-glass);
        border: 1.5px solid var(--border-glass);
        border-radius: 10px;
        color: var(--text-primary);
        font-size: 14px;
        font-family: inherit;
        padding: 11px 13px;
        line-height: 1.4;
        outline: none;
        transition: border-color 0.18s, box-shadow 0.18s;
        -webkit-appearance: none;
      }
      .qs-input:focus {
        border-color: var(--brand-text);
        box-shadow: 0 0 0 3px var(--brand-glow);
      }
      .qs-textarea {
        resize: none;
        line-height: 1.6;
      }

      /* ── Save buttons inside drawers — filled emerald ────────────── */
      .qs-save-btn {
        align-self: flex-end;
        background: var(--brand);
        border: 1px solid var(--accent-primary);
        border-radius: 10px;
        padding: 9px 18px;
        font-size: 13px;
        font-weight: 700;
        color: #fff;
        cursor: pointer;
        transition: background 0.15s, transform 0.12s, box-shadow 0.15s;
        -webkit-tap-highlight-color: transparent;
      }
      .qs-save-btn:active {
        background: var(--brand-hover);
        transform: translateY(1px);
        box-shadow: none;
      }
      .qs-save-btn:disabled {
        opacity: 0.45;
        pointer-events: none;
      }

      /* Drawer section divider */
      .qs-drawer-divider {
        height: 1px;
        background: var(--border-subtle);
        margin: 4px 0;
      }

      /* ── Ghost button (secondary actions in rows) ─────────────────── */
      .qs-ghost-btn {
        background: var(--card-glass);
        border: 1px solid var(--border-glass);
        border-radius: 10px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 600;
        color: var(--text-secondary);
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.15s, transform 0.12s;
        -webkit-tap-highlight-color: transparent;
        flex-shrink: 0;
      }
      .qs-ghost-btn:active {
        background: var(--card-glass-hover);
        transform: translateY(1px);
      }

      /* ── Danger button (Sign Out) ─────────────────────────────────── */
      .qs-danger-btn {
        width: 100%;
        padding: 14px;
        background: transparent;
        border: 1.5px solid rgba(239,68,68,0.25);
        border-radius: 14px;
        color: #ef4444;
        font-size: 14px;
        font-weight: 700;
        cursor: pointer;
        transition: background 0.15s, border-color 0.15s, transform 0.12s;
        -webkit-tap-highlight-color: transparent;
        letter-spacing: 0.01em;
      }
      .qs-danger-btn:active {
        background: rgba(239,68,68,0.08);
        border-color: rgba(239,68,68,0.5);
        transform: scale(0.99);
      }

      /* ── Theme toggle ─────────────────────────────────────────────── */
      .qs-theme-toggle-btn {
        background: var(--card-glass);
        border: 1px solid var(--border-glass);
        border-radius: 10px;
        padding: 8px 14px;
        font-size: 13px;
        font-weight: 700;
        color: var(--text-primary);
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
        transition: background 0.15s, border-color 0.15s, transform 0.12s;
        -webkit-tap-highlight-color: transparent;
      }
      .qs-theme-toggle-btn:active {
        background: var(--card-glass-hover);
        transform: translateY(1px);
      }

      /* ── Category rows ───────────────────────────────────────────── */
      .qs-cat-row {
        display: flex; align-items: center;
        padding: 10px 0;
        gap: 10px;
        border-bottom: 1px solid var(--border-subtle);
        transition: background 0.12s;
      }
      .qs-cat-row:last-child { border-bottom: none; }
      .qs-cat-dot {
        width: 8px; height: 8px;
        border-radius: 50%;
        background: var(--brand);
        flex-shrink: 0;
      }
      .qs-cat-name {
        flex: 1;
        font-size: 14px;
        font-weight: 600;
        color: var(--text-primary);
      }
      .qs-cat-edit-input {
        flex: 1; font-size: 14px; font-weight: 600;
        background: var(--bg-glass) !important;
        border: 1.5px solid var(--accent-primary) !important;
        border-radius: 8px; padding: 5px 10px;
        color: var(--text-primary) !important;
        outline: none; font-family: inherit;
      }
      .qs-cat-icon-btn {
        background: transparent; border: 0;
        padding: 5px 8px; border-radius: 8px;
        font-size: 14px; cursor: pointer;
        color: var(--text-muted);
        transition: color 0.15s, background 0.15s;
      }
      .qs-cat-icon-btn:active { background: var(--card-glass-hover); }
      .qs-cat-icon-btn.danger:active { color: #ef4444; }
      .qs-cat-save-btn {
        background: var(--brand); border: 0;
        padding: 5px 12px; border-radius: 8px;
        font-size: 12px; font-weight: 700;
        color: #fff; cursor: pointer;
        transition: background 0.15s;
      }
      .qs-cat-save-btn:active { background: var(--brand-hover); }
      .qs-cat-cancel-btn {
        background: transparent;
        border: 1px solid var(--border-glass);
        padding: 5px 10px; border-radius: 8px;
        font-size: 12px; font-weight: 600;
        color: var(--text-muted); cursor: pointer;
      }
      .qs-add-cat-row {
        display: flex; gap: 8px; align-items: center;
        padding-top: 12px;
        border-top: 1px solid var(--border-subtle);
        margin-top: 4px;
      }
      .qs-add-cat-input {
        flex: 1; font-size: 13.5px;
        background: var(--bg-glass) !important;
        border: 1.5px solid var(--border-glass);
        border-radius: 10px; padding: 9px 12px;
        color: var(--text-primary) !important;
        outline: none; font-family: inherit;
        transition: border-color 0.18s, box-shadow 0.18s;
      }
      .qs-add-cat-input:focus {
        border-color: var(--brand-text);
        box-shadow: 0 0 0 3px var(--brand-glow);
      }
      .qs-add-cat-btn {
        background: var(--brand); border: 0;
        padding: 9px 16px; border-radius: 10px;
        font-size: 13px; font-weight: 700;
        color: #fff; cursor: pointer;
        white-space: nowrap;
        transition: background 0.15s, transform 0.12s;
      }
      .qs-add-cat-btn:active {
        background: var(--brand-hover);
        transform: translateY(1px);
      }

      /* ── Store sector pill selector ───────────────────────────────── */
      .qs-sector-pill {
        background: var(--bg-glass);
        border: 1.5px solid var(--border-glass);
        border-radius: 20px;
        color: var(--text-secondary);
        font-size: 12px;
        font-weight: 600;
        font-family: inherit;
        padding: 6px 14px;
        cursor: pointer;
        transition: background 0.14s, border-color 0.14s, color 0.14s;
        -webkit-tap-highlight-color: transparent;
        white-space: nowrap;
      }
      .qs-sector-pill:active {
        transform: translateY(1px);
      }
      .qs-sector-pill--active {
        background: var(--brand);
        border-color: var(--accent-primary);
        color: #fff;
      }

      /* ── Sign out section spacer ─────────────────────────────────── */
      .qs-signout-wrap {
        padding: 4px 0 8px;
      }
    `;
    document.head.appendChild(s);
  })();

  function renderSettingsPanel() {
    try {
    let user = currentUser;

    // ── Offline cache fallback ───────────────────────────────────────────
    // When the device is offline, onAuthStateChange may not fire and
    // currentUser stays null. Read the slim identity written to localStorage
    // by the last successful handleAuthUser call so Settings renders fully
    // instead of showing "Loading account…" indefinitely.
    if (!user) {
      try {
        const _raw = localStorage.getItem('qs_user_cache');
        if (_raw) {
          const _cached = JSON.parse(_raw);
          if (_cached && _cached.id) user = _cached;
        }
      } catch(_) {}
    }

    if (!user) {
      // Truly no user — first boot, never logged in, or cache cleared.
      const sp = $('settingsPanel');
      if (sp && !sp.querySelector('#qs-sticky-profile')) {
        sp.innerHTML = '<div style="padding:40px 16px;text-align:center;' +
          'color:var(--text-muted);font-size:13px;">Loading account…</div>';
      }
      return;
    }

    const meta = user.user_metadata || {};
    const businessName = meta.business_name || '';
    const fullName = meta.full_name || '';
    const email = user.email || '';
    const initials = (businessName || fullName || email).slice(0,2).toUpperCase();

    const settingsPanel = $('settingsPanel');
    if (!settingsPanel) return;
    settingsPanel.style.background = '';
    const settingsRenderToken = (settingsPanel.__qsSettingsRenderToken || 0) + 1;
    settingsPanel.__qsSettingsRenderToken = settingsRenderToken;
    let storeUpgradeFlow = false;
    let loadedStoreProfile = null;
    let initialPhoneValue = '';

    function showStoreUpgradeLinkCard(url, hasPhone) {
      const body = settingsPanel.querySelector('.qs-settings-body');
      if (!body || !url) return;
      const previous = settingsPanel.querySelector('#qs-store-upgrade-link-card');
      if (previous) previous.remove();

      const card = document.createElement('section');
      card.id = 'qs-store-upgrade-link-card';
      card.style.cssText = 'box-sizing:border-box;width:calc(100% - 28px);max-width:640px;min-width:0;margin:14px auto 18px;padding:16px;border:1px solid var(--border-glass);border-radius:18px;background:var(--settings-row-icon-bg);';
      const heading = document.createElement('div');
      heading.style.cssText = 'font-size:16px;font-weight:800;color:var(--text-primary);margin-bottom:6px;';
      heading.textContent = 'Your store link is ready';
      const intro = document.createElement('div');
      intro.style.cssText = 'font-size:13px;line-height:1.6;color:var(--text-secondary);margin-bottom:10px;';
      intro.textContent = 'Share your store with customers so they can browse your products and order directly from you.';
      const link = document.createElement('a');
      link.href = url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const storeUrlParts = new URL(url, window.location.origin);
      const hostLabel = document.createElement('span');
      hostLabel.textContent = storeUrlParts.host;
      hostLabel.style.cssText = 'display:block;font-size:11px;font-weight:650;line-height:1.35;color:var(--text-secondary);overflow-wrap:anywhere;';
      const pathLabel = document.createElement('span');
      pathLabel.textContent = storeUrlParts.pathname;
      pathLabel.style.cssText = 'display:block;margin-top:3px;font-size:clamp(16px,4.6vw,19px);font-weight:850;line-height:1.3;letter-spacing:-.35px;color:var(--brand-text);overflow-wrap:anywhere;word-break:break-word;';
      link.appendChild(hostLabel);
      link.appendChild(pathLabel);
      link.setAttribute('aria-label', 'Open your store: ' + url);
      link.style.cssText = 'display:block;box-sizing:border-box;width:100%;max-width:100%;min-width:0;padding:11px 12px;margin:0 0 12px;border:1px solid var(--border-glass);border-radius:12px;background:var(--card-glass,rgba(0,0,0,.12));text-decoration:none;overflow-wrap:anywhere;';
      const actions = document.createElement('div');
      actions.style.cssText = 'display:flex;gap:8px;flex-wrap:wrap;';
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.className = 'qs-ghost-btn';
      copy.textContent = 'Copy link';
      copy.addEventListener('click', async function () {
        try {
          if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(url);
          } else {
            const area = document.createElement('textarea');
            area.value = url;
            area.setAttribute('readonly', '');
            area.style.position = 'fixed';
            area.style.opacity = '0';
            document.body.appendChild(area);
            area.select();
            const copied = document.execCommand('copy');
            area.remove();
            if (!copied) throw new Error('Clipboard unavailable');
          }
          toast('Store link copied ✓');
        } catch (_) {
          toast('Copy is unavailable here. Long-press the link to copy it.', 'error');
        }
      });
      const share = document.createElement('button');
      share.type = 'button';
      share.className = 'qs-ghost-btn';
      share.textContent = 'Share on WhatsApp';
      share.addEventListener('click', function () {
        const message = 'Visit my store: ' + url;
        window.open('https://wa.me/?text=' + encodeURIComponent(message), '_blank', 'noopener,noreferrer');
      });
      card.appendChild(heading);
      card.appendChild(intro);
      card.appendChild(link);
      actions.appendChild(copy);
      actions.appendChild(share);
      card.appendChild(actions);
      if (!hasPhone) {
        const warning = document.createElement('div');
        warning.style.cssText = 'margin-top:12px;padding:10px 12px;border-radius:10px;background:rgba(245,158,11,.10);color:var(--text-secondary);font-size:12px;line-height:1.55;';
        warning.textContent = 'Your store link works, but customers may not be able to message you from the store until you add a valid WhatsApp number in Edit Account.';
        card.appendChild(warning);
      }
      body.insertBefore(card, body.firstChild);
    }

    // Load avatar + tagline from DB (non-blocking)
    getUserProfile(user.id).then(function(profile) {
      if (settingsPanel.__qsSettingsRenderToken !== settingsRenderToken || !profile) return;
      loadedStoreProfile = profile;
      if (profile.avatar_url && !state._avatarUrl) {
        // Validate https:// scheme before storing or injecting into DOM.
        // escapeHtml() alone does not block javascript: URIs as attribute values.
        // This mirrors the safeImgSrc() pattern in catalog.js.
        const safeAvatarFromDb = (typeof profile.avatar_url === 'string' &&
          profile.avatar_url.startsWith('https://')) ? profile.avatar_url : '';
        if (safeAvatarFromDb) {
          state._avatarUrl = safeAvatarFromDb;
          const avatarEl = settingsPanel.querySelector('#qs-avatar-btn');
          if (avatarEl) {
            avatarEl.innerHTML = `<img src="${escapeHtml(safeAvatarFromDb)}" alt="Profile photo"><div class="qs-sp-cam" aria-hidden="true">📷</div>`;
          }
        }
      }
      // Pre-fill tagline textarea with existing value
      const taglineInput = settingsPanel.querySelector('#qs-tagline-input');
      if (taglineInput && profile.tagline) taglineInput.value = profile.tagline;
      // Pre-fill location
      const locationInput = settingsPanel.querySelector('#qs-location-input');
      if (locationInput && profile.location) locationInput.value = profile.location;
      // Prefer the database profile as the source of truth for editable details.
      const businessInput = settingsPanel.querySelector('#qs-account-business');
      if (businessInput && profile.business_name) businessInput.value = profile.business_name;
      // Prefer the owner-only DB value. Older clients may have saved the
      // number only on this device; reuse that value too, then backfill DB on
      // save. Invalid legacy values remain visible so the vendor can correct them.
      const phoneInput = settingsPanel.querySelector('#qs-account-phone');
      initialPhoneValue = String(profile.phone_number || '').trim();
      if (!initialPhoneValue) {
        try { initialPhoneValue = String(localStorage.getItem('qs_seller_phone') || '').trim(); } catch (_) {}
      }
      if (phoneInput && initialPhoneValue) phoneInput.value = initialPhoneValue;
      // Existing-vendor upgrade is limited to accounts created before the clean-URL release
      // and vendors who currently satisfy the marketplace active/entitlement rule.
      const upgradeRow = settingsPanel.querySelector('#qs-store-upgrade-row');
      if (upgradeRow && isExistingActiveVendorForStoreUpgrade(user, profile, Date.now())) {
        upgradeRow.hidden = false;
        upgradeRow.style.display = 'flex';
        const rowTitle = upgradeRow.querySelector('[data-upgrade-title]');
        const rowSub = upgradeRow.querySelector('[data-upgrade-sub]');
        if (rowTitle) rowTitle.textContent = profile.public_slug ? 'Your Store Link' : 'Create Your Store Link';
        if (rowSub) rowSub.textContent = profile.public_slug
          ? 'Copy your permanent store link'
          : 'Use your business name to create a clean link';
        upgradeRow.addEventListener('click', function () {
          if (profile.public_slug) {
            const url = window.location.origin + '/' + encodeURIComponent(profile.public_slug);
            showStoreUpgradeLinkCard(url, normalizeQuickShopWhatsAppPhone(profile.phone_number).valid);
            return;
          }
          storeUpgradeFlow = true;
          const saveBtn = settingsPanel.querySelector('#qs-account-save');
          if (saveBtn) saveBtn.textContent = 'Save & create my store link';
          const drawer = settingsPanel.querySelector('#qs-drawer-account');
          if (drawer && !drawer.classList.contains('open')) toggleDrawer('qs-drawer-account', 'qs-btn-edit-account');
          if (drawer && drawer.scrollIntoView) drawer.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }

      if (upgradeRow && shouldShowExistingVendorStoreUpgrade(user, profile, Date.now()) &&
          !settingsPanel.querySelector('#qs-store-upgrade-invitation')) {
        const body = settingsPanel.querySelector('.qs-settings-body');
        if (body) {
          const invitation = document.createElement('section');
          invitation.id = 'qs-store-upgrade-invitation';
          invitation.style.cssText = 'margin:14px 14px 18px;padding:18px;border:1px solid var(--border-glass);border-radius:18px;background:linear-gradient(145deg,rgba(16,185,129,.12),var(--settings-row-icon-bg));';
          const brand = document.createElement('div');
          brand.style.cssText = 'font-size:11px;font-weight:800;letter-spacing:.9px;text-transform:uppercase;color:var(--brand-text);margin-bottom:8px;';
          brand.textContent = 'YOUR ONLINE STORE';
          const title = document.createElement('div');
          title.style.cssText = 'font-size:19px;line-height:1.25;font-weight:850;color:var(--text-primary);margin-bottom:8px;';
          title.textContent = 'Give your store a cleaner link.';
          const copy = document.createElement('div');
          copy.style.cssText = 'font-size:13px;line-height:1.65;color:var(--text-secondary);margin-bottom:14px;';
          copy.textContent = 'Create a memorable store link based on the business name your customers know. Review your store name and WhatsApp contact first. This is included with your active account — no extra payment is needed, and your existing customer links will keep working.';
          const review = document.createElement('button');
          review.type = 'button';
          review.className = 'qs-save-btn';
          review.textContent = 'Review my store details';
          review.addEventListener('click', function () {
            storeUpgradeFlow = true;
            const saveBtn = settingsPanel.querySelector('#qs-account-save');
            if (saveBtn) saveBtn.textContent = 'Save & create my store link';
            const drawer = settingsPanel.querySelector('#qs-drawer-account');
            if (drawer && !drawer.classList.contains('open')) toggleDrawer('qs-drawer-account', 'qs-btn-edit-account');
            if (drawer && drawer.scrollIntoView) drawer.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
          const dismiss = document.createElement('button');
          dismiss.type = 'button';
          dismiss.className = 'qs-ghost-btn';
          dismiss.style.cssText = 'margin-top:9px;width:100%;';
          dismiss.textContent = 'Not now';
          dismiss.addEventListener('click', async function () {
            const sb = getClient();
            const activeUser = getUser() || user;
            if (!sb || !activeUser) { toast('Please reconnect and try again.', 'error'); return; }
            dismiss.disabled = true;
            try {
              const metadata = Object.assign({}, activeUser.user_metadata || {}, {
                qs_store_upgrade_dismissed_at: new Date().toISOString()
              });
              const result = await sb.auth.updateUser({ data: metadata });
              if (result.error) throw result.error;
              if (!result.data || !result.data.user) throw new Error('QuickShop could not confirm your choice was saved.');
              currentUser = result.data.user;
              storeUpgradeFlow = false;
              const saveBtn = settingsPanel.querySelector('#qs-account-save');
              if (saveBtn) saveBtn.textContent = 'Save Changes';
              invitation.remove();
              toast('No problem. You can upgrade later from Settings.');
            } catch (error) {
              errlog('store upgrade dismissal', error);
              toast('Could not save your choice. Please try again.', 'error');
              dismiss.disabled = false;
            }
          });
          invitation.appendChild(brand);
          invitation.appendChild(title);
          invitation.appendChild(copy);
          invitation.appendChild(review);
          invitation.appendChild(dismiss);
          body.insertBefore(invitation, body.firstChild);
        }
      }

      // Pre-fill delivery radio
      if (typeof profile.delivery_available === 'boolean') {
        const radioId = profile.delivery_available ? '#qs-delivery-yes' : '#qs-delivery-no';
        const radio = settingsPanel.querySelector(radioId);
        if (radio) radio.checked = true;
      }
      // Pre-fill store sector pill selector
      if (profile.store_sector) {
        const activePill = settingsPanel.querySelector(
          '.qs-sector-pill[data-sector="' + escapeHtml(profile.store_sector) + '"]'
        );
        if (activePill) {
          settingsPanel.querySelectorAll('.qs-sector-pill').forEach(function(p) {
            p.classList.remove('qs-sector-pill--active');
            p.setAttribute('aria-pressed', 'false');
          });
          activePill.classList.add('qs-sector-pill--active');
          activePill.setAttribute('aria-pressed', 'true');
        }
      }
    }).catch(function() {});

    const currentTheme = document.documentElement.getAttribute('data-theme') || 'dark';

    settingsPanel.innerHTML = `

      <!-- ── Sticky profile header ───────────────────────────────── -->
      <div class="qs-sticky-profile" id="qs-sticky-profile">
        <div class="qs-sp-avatar" id="qs-avatar-btn" tabindex="0" role="button"
             aria-label="Change profile photo">
          ${state._avatarUrl
            ? `<img src="${escapeHtml(state._avatarUrl)}" alt="Profile photo">`
            : escapeHtml(initials)}
          <div class="qs-sp-cam" aria-hidden="true">📷</div>
        </div>
        <input type="file" id="qs-avatar-input" accept="image/jpeg,image/png,image/webp"
               style="display:none" aria-hidden="true">
        <div class="qs-sp-info">
          <div class="qs-sp-name">${escapeHtml(businessName || fullName || email)}</div>
          ${(businessName && fullName && fullName !== businessName)
            ? `<div class="qs-sp-email">${escapeHtml(fullName)}</div>`
            : ''}
          <div class="qs-sp-email">${escapeHtml(email)}</div>
        </div>
        <div class="qs-sp-badge online" id="qs-sp-status-badge">
          <span class="qs-sp-dot"></span>
          <span class="qs-sp-badge-text">Online</span>
        </div>
      </div>

      <!-- ── Scrollable settings body ─────────────────────────────── -->
      <div class="qs-settings-body">

        <!-- ── Account & Store actions ────────────────────────────── -->
        <div>
          <div class="qs-s-section-title">Account &amp; Store</div>
          <div class="qs-s-section">
            <div class="qs-action-row">

              <!-- Edit Account row -->
              <button id="qs-btn-edit-account" class="qs-action-btn" aria-expanded="false">
                <div class="qs-row-icon">✏️</div>
                <div class="qs-action-label">
                  <div>Edit Account</div>
                  <div class="qs-action-sub">Name, business name, phone</div>
                </div>
                <div class="qs-row-chevron">
                  <svg width="7" height="12" viewBox="0 0 7 12" fill="none">
                    <path d="M1 1l5 5-5 5" stroke="currentColor" stroke-width="1.6"
                          stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </div>
              </button>

              <!-- Edit Account drawer -->
              <div id="qs-drawer-account" class="qs-drawer" aria-hidden="true">
                <div class="qs-drawer-inner">
                  <div class="qs-drawer-content">
                    <div>
                      <div class="qs-field-label">Full Name</div>
                      <input id="qs-account-name" class="qs-input" type="text" maxlength="80"
                        placeholder="Your full name"
                        value="${escapeHtml(fullName)}" />
                    </div>
                    <div>
                      <div class="qs-field-label">Business Name</div>
                      <div class="qs-field-sub">Use the name customers recognise. When you create your clean QuickShop link, this name forms the permanent URL. You can change the displayed name later, but the link itself will stay the same.</div>
                      <input id="qs-account-business" class="qs-input" type="text" maxlength="80"
                        placeholder="Your store or business name"
                        value="${escapeHtml(businessName)}" />
                    </div>
                    <div>
                      <div class="qs-field-label">WhatsApp Contact Number</div>
                      <div class="qs-field-sub">Use the full international number, including country code. Example: 2348012345678 or +234 801 234 5678.</div>
                      <input id="qs-account-phone" class="qs-input" type="tel" inputmode="tel" maxlength="24"
                        placeholder="+234 801 234 5678" />
                      <div style="margin-top:9px;padding:12px;border-radius:12px;background:var(--settings-row-icon-bg);border:1px solid var(--border-glass);font-size:12px;line-height:1.65;color:var(--text-secondary);">
                        <strong style="color:var(--text-primary);display:block;margin-bottom:4px;">Why this matters</strong>
                        Customers use this number to contact you and place orders from your QuickShop store. If it is missing, incorrect, or not connected to an active WhatsApp account, customers may not be able to reach you and you could miss enquiries or orders.
                        <div style="margin-top:7px;">QuickShop removes non-digit characters (including spaces, + signs and punctuation), but it does not add a missing country code or correct a wrong number. A local number such as 08012345678 is not the same as the international format 2348012345678. When adding +234, remove the local leading 0; do not enter 23408012345678.</div>
                        <div style="margin-top:7px;">Leave the field blank or unchanged to keep your saved number. To change it, replace it with the correct international number.</div>
                      </div>
                      <button id="qs-test-whatsapp" type="button" class="qs-ghost-btn" style="margin-top:10px;width:100%;">Open WhatsApp to check this number</button>
                      <div style="margin-top:6px;font-size:11px;line-height:1.5;color:var(--text-muted);">This opens WhatsApp only. QuickShop does not send a message or automatically verify that the number has an active WhatsApp account.</div>
                    </div>
                    <button id="qs-account-save" class="qs-save-btn">Save Changes</button>
                  </div>
                </div>
              </div>

              <!-- Edit Store row -->
              <button id="qs-btn-edit-store" class="qs-action-btn" aria-expanded="false">
                <div class="qs-row-icon">🏪</div>
                <div class="qs-action-label">
                  <div>Edit Store</div>
                  <div class="qs-action-sub">Tagline, location, delivery</div>
                </div>
                <div class="qs-row-chevron">
                  <svg width="7" height="12" viewBox="0 0 7 12" fill="none">
                    <path d="M1 1l5 5-5 5" stroke="currentColor" stroke-width="1.6"
                          stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </div>
              </button>

              <!-- Edit Store drawer -->
              <div id="qs-drawer-store" class="qs-drawer" aria-hidden="true">
                <div class="qs-drawer-inner">
                  <div class="qs-drawer-content">
                    <div>
                      <div class="qs-field-label">Store Tagline</div>
                      <div class="qs-field-sub">Shown on your catalog — max 120 characters</div>
                      <textarea id="qs-tagline-input" class="qs-input qs-textarea"
                        maxlength="120" rows="2"
                        placeholder="e.g. Get confidence in a bottle from ALL'S Signature"></textarea>
                    </div>
                    <button id="qs-tagline-save" class="qs-save-btn">Save Tagline</button>
                    <div class="qs-drawer-divider"></div>
                    <div>
                      <div class="qs-field-label">Location</div>
                      <div class="qs-field-sub">City or area shown on your catalog — e.g. Lagos, Abuja, Ibadan</div>
                      <input id="qs-location-input" class="qs-input" type="text" maxlength="80"
                        placeholder="e.g. Lagos Island, Lagos" />
                    </div>
                    <div style="margin-top:14px;">
                      <div class="qs-field-label">Delivery Available?</div>
                      <div class="qs-field-sub">Customers will see this on your catalog as a trust signal</div>
                      <div style="display:flex;gap:10px;margin-top:8px;">
                        <label style="display:flex;align-items:center;gap:7px;cursor:pointer;font-size:13px;color:var(--text-secondary);">
                          <input type="radio" id="qs-delivery-yes" name="qs-delivery" value="yes"
                                 style="accent-color:var(--brand);width:16px;height:16px;" />
                          🚚 Yes, I deliver
                        </label>
                        <label style="display:flex;align-items:center;gap:7px;cursor:pointer;font-size:13px;color:var(--text-secondary);">
                          <input type="radio" id="qs-delivery-no" name="qs-delivery" value="no"
                                 style="accent-color:var(--brand);width:16px;height:16px;" />
                          🏪 Pickup only
                        </label>
                      </div>
                    </div>
                    <button id="qs-store-info-save" class="qs-save-btn" style="margin-top:16px;">Save Location &amp; Delivery</button>
                    <div class="qs-drawer-divider"></div>
                    <div>
                      <div class="qs-field-label" style="margin-bottom:4px;">Store Sector</div>
                      <div class="qs-field-sub">This tells buyers what kind of store you run. It shows you in the right section of the QuickShop marketplace.</div>
                      <div id="qs-sector-pills" style="display:flex;flex-wrap:wrap;gap:8px;margin-top:10px;" role="group" aria-label="Store sector">
                        <button type="button" class="qs-sector-pill" data-sector="Fragrance" aria-pressed="false">Fragrance</button>
                        <button type="button" class="qs-sector-pill" data-sector="Fashion" aria-pressed="false">Fashion</button>
                        <button type="button" class="qs-sector-pill" data-sector="Shoes" aria-pressed="false">Shoes</button>
                        <button type="button" class="qs-sector-pill" data-sector="Bags" aria-pressed="false">Bags</button>
                        <button type="button" class="qs-sector-pill" data-sector="Beauty" aria-pressed="false">Beauty</button>
                        <button type="button" class="qs-sector-pill" data-sector="Electronics" aria-pressed="false">Electronics</button>
                        <button type="button" class="qs-sector-pill" data-sector="Food" aria-pressed="false">Food</button>
                        <button type="button" class="qs-sector-pill" data-sector="Home" aria-pressed="false">Home</button>
                      </div>
                      <button id="qs-sector-save" class="qs-save-btn" style="margin-top:14px;">Save Sector</button>
                    </div>
                    <div class="qs-drawer-divider"></div>
                    <div>
                      <div class="qs-field-label" style="margin-bottom:10px;">Categories</div>
                      <div id="qs-cat-list"></div>
                      <div class="qs-add-cat-row">
                        <input id="newCategoryName" class="qs-add-cat-input"
                               type="text" placeholder="New category name…" />
                        <button id="addCategoryBtn" class="qs-add-cat-btn">+ Add</button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              <!-- Existing active vendors receive the clean-link upgrade here. -->
              <button id="qs-store-upgrade-row" class="qs-action-btn" type="button" hidden style="display:none;">
                <div class="qs-row-icon">🔗</div>
                <div class="qs-action-label">
                  <div data-upgrade-title>Create Your New Store Link</div>
                  <div class="qs-action-sub" data-upgrade-sub>Create a clean link using your business name</div>
                </div>
                <div class="qs-row-chevron">
                  <svg width="7" height="12" viewBox="0 0 7 12" fill="none">
                    <path d="M1 1l5 5-5 5" stroke="currentColor" stroke-width="1.6"
                          stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </div>
              </button>

              <!-- Share Catalog row -->
              <button id="qs-action-share" class="qs-action-btn qs-action-share-btn" type="button"
                aria-label="Share your catalog to WhatsApp">
                <div class="qs-row-icon">📤</div>
                <div class="qs-action-label">
                  <div>Share Catalog</div>
                  <div class="qs-action-sub">Send your store link to customers</div>
                </div>
                <div class="qs-row-chevron">
                  <svg width="7" height="12" viewBox="0 0 7 12" fill="none">
                    <path d="M1 1l5 5-5 5" stroke="currentColor" stroke-width="1.6"
                          stroke-linecap="round" stroke-linejoin="round"/>
                  </svg>
                </div>
              </button>

            </div>
          </div>
        </div>

        <!-- ── Appearance ──────────────────────────────────────────── -->
        <div>
          <div class="qs-s-section-title">Appearance</div>
          <div class="qs-s-section">
            <div class="qs-s-row">
              <div>
                <div class="qs-s-row-label">Theme</div>
                <div class="qs-s-row-sub qs-theme-sub">Currently ${currentTheme} mode</div>
              </div>
              <button class="qs-theme-toggle-btn" data-current="${currentTheme}">
                ${currentTheme === 'dark' ? '☀️ Light' : '🌙 Dark'}
              </button>
            </div>
            <div class="qs-s-row" id="qs-install-row">
              <div>
                <div class="qs-s-row-label">Install App</div>
                <div class="qs-s-row-sub" id="qs-install-sub">Add QuickShop to your home screen</div>
              </div>
              <button id="qs-install-btn" class="qs-ghost-btn"
                style="color:var(--brand-text);border-color:var(--accent-primary);">
                📲 Install
              </button>
            </div>
          </div>
        </div>

        <!-- ── Store Data ──────────────────────────────────────────── -->
        <div>
          <div class="qs-s-section-title">Store Data</div>
          <div class="qs-s-section">
            <div class="qs-s-row">
              <div>
                <div class="qs-s-row-label">Sync to Cloud</div>
                <div class="qs-s-row-sub">Push all local products to Supabase now</div>
              </div>
              <button id="btnSyncNow" class="qs-ghost-btn"
                style="color:var(--brand-text);border-color:var(--accent-primary);">☁️ Sync</button>
            </div>
            <div class="qs-s-row">
              <div>
                <div class="qs-s-row-label">Demo Products</div>
                <div class="qs-s-row-sub">Load 4 sample products to explore the app</div>
              </div>
              <button id="btnLoadDemo" class="qs-ghost-btn">Load Demo</button>
            </div>
            <div class="qs-s-row">
              <div>
                <div class="qs-s-row-label">Clear All Data</div>
                <div class="qs-s-row-sub">Permanently delete all products and sales</div>
              </div>
              <button id="btnClearStore" class="qs-ghost-btn"
                style="color:#ef4444;border-color:rgba(239,68,68,0.25);">Clear</button>
            </div>
          </div>
        </div>

        <!-- ── Activity Log ────────────────────────────────────────── -->
        <div class="qs-s-section">
          <div id="activityLogArea"></div>
        </div>

        <!-- ── Activation & Payment ─────────────────────────────────── -->
        <div>
          <div class="qs-s-section-title">Activation &amp; Payment</div>
          <div class="qs-s-section" id="qs-activation-payment-section">
            <div id="qs-activation-payment-body" style="padding:16px;color:var(--text-muted);font-size:13px;">Checking activation status…</div>
          </div>
        </div>

        <!-- ── Referral Programme ──────────────────────────────────── -->
        <div>
          <div class="qs-s-section-title">Referral Programme</div>
          <div class="qs-s-section" id="qs-referral-section">
            <div id="qs-referral-body" style="padding:16px;">
              <div style="color:var(--text-muted);font-size:13px;">Loading…</div>
            </div>
          </div>
        </div>

        <!-- ── About ──────────────────────────────────────────────── -->
        <div>
          <div class="qs-s-section-title">More</div>
          <div class="qs-s-section">
            <button id="qs-about-btn" class="qs-action-btn"
              style="border-bottom:none;"
              aria-label="About QuickShop">
              <div class="qs-row-icon">⚡</div>
              <div class="qs-action-label">
                <div>About QuickShop</div>
                <div class="qs-action-sub">Version 2.5 · Built for traders</div>
              </div>
              <div class="qs-row-chevron">
                <svg width="7" height="12" viewBox="0 0 7 12" fill="none">
                  <path d="M1 1l5 5-5 5" stroke="currentColor" stroke-width="1.6"
                        stroke-linecap="round" stroke-linejoin="round"/>
                </svg>
              </div>
            </button>
          </div>
        </div>

        <!-- ── Sign Out ────────────────────────────────────────────── -->
        <div class="qs-signout-wrap">
          <button id="btnLogout" class="qs-danger-btn">Sign Out</button>
        </div>

      </div><!-- /.qs-settings-body -->

    `;

    // Wire avatar upload
    const avatarBtn   = settingsPanel.querySelector('#qs-avatar-btn');
    const avatarInput = settingsPanel.querySelector('#qs-avatar-input');
    if (avatarBtn && avatarInput) {
      avatarBtn.addEventListener('click', () => avatarInput.click());
      avatarBtn.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); avatarInput.click(); } });
      avatarInput.addEventListener('change', async function () {
        const file = this.files && this.files[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) { toast('Image too large (max 5 MB)', 'error'); return; }
        const sb = getClient();
        const u  = getUser();
        if (!sb || !u) { toast('Not logged in', 'error'); return; }
        avatarBtn.classList.add('qs-sp-uploading');
        showLoading(true, 'Uploading photo…');
        try {
          const blob     = await compressImage(file, 400, 0.85);
          const fileName = u.id + '/avatar_' + Date.now() + '.jpg';
          const { error: upErr } = await sb.storage.from('user_images').upload(fileName, blob, { contentType: 'image/jpeg', upsert: false });
          if (upErr) throw upErr;
          const { data: urlData } = sb.storage.from('user_images').getPublicUrl(fileName);
          const avatarUrl = urlData.publicUrl;
          const safeAvatarUrl = (typeof avatarUrl === 'string' && avatarUrl.startsWith('https://')) ? avatarUrl : '';
          if (!safeAvatarUrl) throw new Error('Avatar URL is not a valid https URL');
          await setUserProfile(u.id, {
            name: u.user_metadata?.full_name || '',
            businessName: u.user_metadata?.business_name || '',
            email: u.email || '',
            createdAt: Date.now(),
            avatarUrl: safeAvatarUrl
          });
          state._avatarUrl = safeAvatarUrl;
          const imgEl = avatarBtn.querySelector('img');
          if (imgEl) {
            imgEl.src = safeAvatarUrl;
          } else {
            avatarBtn.innerHTML = `<img src="${escapeHtml(safeAvatarUrl)}" alt="Profile photo"><div class="qs-sp-cam" aria-hidden="true">📷</div>`;
          }
          toast('Profile photo updated ✓');
        } catch (err) {
          errlog('Avatar upload failed', err);
          const reason = err && err.message
        ? err.message
        : 'The image could not be prepared or uploaded. Try a JPG, PNG or WebP image.';
      toast('Upload failed: ' + reason, 'error');
        } finally {
          avatarBtn.classList.remove('qs-sp-uploading');
          showLoading(false);
          avatarInput.value = '';
        }
      });
    }

    // Wire theme toggle
    settingsPanel.querySelectorAll('.qs-theme-toggle-btn').forEach(btn => {
      btn.addEventListener('click', toggleTheme);
    });

    // ── Drawer toggle helper ──────────────────────────────────────────────
    // Only one drawer open at a time — opening one closes the other.
    function toggleDrawer(drawerId, btnId) {
      const drawer  = settingsPanel.querySelector('#' + drawerId);
      const btn     = settingsPanel.querySelector('#' + btnId);
      const otherDrawerIds = ['qs-drawer-account', 'qs-drawer-store'].filter(id => id !== drawerId);
      if (!drawer || !btn) return;
      const isOpen = drawer.classList.contains('open');
      // Close all drawers first
      otherDrawerIds.forEach(id => {
        const d = settingsPanel.querySelector('#' + id);
        const otherId = id === 'qs-drawer-account' ? 'qs-btn-edit-account' : 'qs-btn-edit-store';
        const b = settingsPanel.querySelector('#' + otherId);
        if (d) { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); }
        if (b) b.setAttribute('aria-expanded', 'false');
      });
      // Toggle target
      if (isOpen) {
        drawer.classList.remove('open');
        drawer.setAttribute('aria-hidden', 'true');
        btn.setAttribute('aria-expanded', 'false');
      } else {
        drawer.classList.add('open');
        drawer.setAttribute('aria-hidden', 'false');
        btn.setAttribute('aria-expanded', 'true');
      }
    }

    // Wire Edit Account button
    const editAccountBtn = settingsPanel.querySelector('#qs-btn-edit-account');
    if (editAccountBtn) {
      editAccountBtn.addEventListener('click', function () {
        const drawer = settingsPanel.querySelector('#qs-drawer-account');
        if (drawer && drawer.classList.contains('open') && storeUpgradeFlow) {
          storeUpgradeFlow = false;
          const saveBtn = settingsPanel.querySelector('#qs-account-save');
          if (saveBtn) saveBtn.textContent = 'Save Changes';
        }
        toggleDrawer('qs-drawer-account', 'qs-btn-edit-account');
      });
    }

    // Let vendors check the destination in WhatsApp themselves. This opens a
    // chat attempt only; it cannot prove that the number is registered/active.
    const testWhatsAppBtn = settingsPanel.querySelector('#qs-test-whatsapp');
    if (testWhatsAppBtn) {
      testWhatsAppBtn.addEventListener('click', function () {
        const input = settingsPanel.querySelector('#qs-account-phone');
        const parsed = normalizeQuickShopWhatsAppPhone(input ? input.value : '');
        if (!parsed.valid) {
          toast(parsed.reason === 'country-code'
            ? 'For Nigerian numbers, use 2348012345678 — not 08012345678 or 23408012345678.'
            : 'Enter a valid international number with country code.', 'error');
          return;
        }
        window.open('https://wa.me/' + parsed.digits, '_blank', 'noopener,noreferrer');
      });
    }

    // Wire Edit Store button
    const editStoreBtn = settingsPanel.querySelector('#qs-btn-edit-store');
    if (editStoreBtn) {
      editStoreBtn.addEventListener('click', function () {
        toggleDrawer('qs-drawer-store', 'qs-btn-edit-store');
      });
    }

    // Wire tagline save
    const taglineSaveBtn = settingsPanel.querySelector('#qs-tagline-save');
    if (taglineSaveBtn) {
      taglineSaveBtn.addEventListener('click', async function () {
        const taglineInput = settingsPanel.querySelector('#qs-tagline-input');
        const tagline = (taglineInput ? taglineInput.value : '').trim().slice(0, 120);
        const u = getUser();
        const sb = getClient();
        if (!u || !sb) { toast('Not logged in', 'error'); return; }
        taglineSaveBtn.disabled = true;
        taglineSaveBtn.textContent = 'Saving…';
        try {
          const { error } = await sb.from('profiles')
            .update({ tagline: tagline || null })
            .eq('id', u.id);
          if (error) throw error;
          toast('Tagline saved ✓');
        } catch (e) {
          errlog('tagline save', e);
          toast('Failed to save tagline', 'error');
        } finally {
          taglineSaveBtn.disabled = false;
          taglineSaveBtn.textContent = 'Save Tagline';
        }
      });
    }

    // Wire location + delivery save
    const storeInfoSaveBtn = settingsPanel.querySelector('#qs-store-info-save');
    if (storeInfoSaveBtn) {
      storeInfoSaveBtn.addEventListener('click', async function () {
        const locationInput = settingsPanel.querySelector('#qs-location-input');
        const deliveryYes   = settingsPanel.querySelector('#qs-delivery-yes');
        const deliveryNo    = settingsPanel.querySelector('#qs-delivery-no');
        const newLocation   = (locationInput ? locationInput.value : '').trim().slice(0, 80);
        // delivery_available: true if Yes checked, false if No checked, null if neither
        var deliveryAvailable = null;
        if (deliveryYes && deliveryYes.checked) deliveryAvailable = true;
        else if (deliveryNo && deliveryNo.checked) deliveryAvailable = false;
        const u  = getUser();
        const sb = getClient();
        if (!u || !sb) { toast('Not logged in', 'error'); return; }
        storeInfoSaveBtn.disabled = true;
        storeInfoSaveBtn.textContent = 'Saving…';
        try {
          const updatePayload = { location: newLocation || null };
          if (deliveryAvailable !== null) updatePayload.delivery_available = deliveryAvailable;
          const { error } = await sb.from('profiles')
            .update(updatePayload)
            .eq('id', u.id);
          if (error) throw error;
          toast('Location & delivery saved ✓');
        } catch (e) {
          errlog('store info save', e);
          toast('Failed to save: ' + (e.message || 'unknown error'), 'error');
        } finally {
          storeInfoSaveBtn.disabled = false;
          storeInfoSaveBtn.textContent = 'Save Location & Delivery';
        }
      });
    }

    // Wire sector pill toggle
    const sectorPillsContainer = settingsPanel.querySelector('#qs-sector-pills');
    if (sectorPillsContainer) {
      sectorPillsContainer.addEventListener('click', function (e) {
        const pill = e.target.closest('.qs-sector-pill');
        if (!pill) return;
        const alreadyActive = pill.classList.contains('qs-sector-pill--active');
        settingsPanel.querySelectorAll('.qs-sector-pill').forEach(function (p) {
          p.classList.remove('qs-sector-pill--active');
          p.setAttribute('aria-pressed', 'false');
        });
        if (!alreadyActive) {
          pill.classList.add('qs-sector-pill--active');
          pill.setAttribute('aria-pressed', 'true');
        }
      });
    }

    // Wire sector save
    const sectorSaveBtn = settingsPanel.querySelector('#qs-sector-save');
    if (sectorSaveBtn) {
      sectorSaveBtn.addEventListener('click', async function () {
        const activePill = settingsPanel.querySelector('.qs-sector-pill--active');
        const sector = activePill ? activePill.dataset.sector : null;
        const u  = getUser();
        const sb = getClient();
        if (!u || !sb) { toast('Not logged in', 'error'); return; }
        sectorSaveBtn.disabled = true;
        sectorSaveBtn.textContent = 'Saving…';
        try {
          const { error } = await sb.from('profiles')
            .update({ store_sector: sector || null })
            .eq('id', u.id);
          if (error) throw error;
          toast('Store sector saved ✓');
        } catch (e) {
          errlog('sector save', e);
          toast('Failed to save sector: ' + (e.message || 'unknown error'), 'error');
        } finally {
          sectorSaveBtn.disabled = false;
          sectorSaveBtn.textContent = 'Save Sector';
        }
      });
    }

    // Wire account details save
    const accountSaveBtn = settingsPanel.querySelector('#qs-account-save');
    if (accountSaveBtn) {
      accountSaveBtn.addEventListener('click', async function () {
        const nameInput     = settingsPanel.querySelector('#qs-account-name');
        const businessInput = settingsPanel.querySelector('#qs-account-business');
        const phoneInput    = settingsPanel.querySelector('#qs-account-phone');
        const newName     = (nameInput     ? nameInput.value     : '').trim().slice(0, 80);
        const newBusiness = (businessInput ? businessInput.value : '').trim().slice(0, 80);
        const phoneRaw    = phoneInput ? phoneInput.value.trim() : '';
        const phoneState  = resolveQuickShopPhoneSaveState(
          phoneRaw, initialPhoneValue, loadedStoreProfile && loadedStoreProfile.phone_number
        );
        const parsedPhone = { valid: phoneState.valid, reason: phoneState.reason };
        const newPhone    = phoneState.digits;
        const phoneUnchanged = phoneState.unchanged;
        const shouldSavePhone = phoneState.shouldSave;
        const u  = getUser();
        const sb = getClient();
        if (!u || !sb) { toast('Not logged in', 'error'); return; }
        if (!newName && !newBusiness) {
          toast('Please enter at least a name or business name', 'error');
          return;
        }
        if (storeUpgradeFlow && !newBusiness) {
          toast('Enter the business name customers should recognise before creating your store link.', 'error');
          if (businessInput) businessInput.focus();
          return;
        }
        if (phoneRaw && !parsedPhone.valid && !phoneUnchanged) {
          toast(parsedPhone.reason === 'country-code'
            ? 'For Nigerian numbers, use 2348012345678 — not 08012345678 or 23408012345678.'
            : 'Enter 7–15 digits with the international country code.', 'error');
          if (phoneInput) phoneInput.focus();
          return;
        }
        accountSaveBtn.disabled = true;
        accountSaveBtn.textContent = storeUpgradeFlow ? 'Saving store details…' : 'Saving…';
        let profileWriteSucceeded = false;
        let phoneWriteSucceeded = !shouldSavePhone;
        let slugCreated = false;
        try {
          const { data: authData, error: authErr } = await sb.auth.updateUser({
            data: Object.assign({}, u.user_metadata || {}, {
              full_name: newName || null,
              business_name: newBusiness || null
            })
          });
          if (authErr) throw authErr;
          if (authData && authData.user) currentUser = authData.user;
          const profileSaved = await setUserProfile(u.id, {
            name: newName || '', businessName: newBusiness || '',
            email: u.email || ''
          });
          if (!profileSaved) throw new Error('Your account details could not be saved to your QuickShop profile.');
          profileWriteSucceeded = true;
          // A blank phone field never erases a saved number. A supplied number
          // must be accepted by the DB before local storage is updated.
          if (shouldSavePhone) {
            const { data: phoneSaved, error: phoneError } = await sb.from('profiles')
              .update({ phone_number: newPhone })
              .eq('id', u.id)
              .select('id')
              .single();
            if (phoneError) throw phoneError;
            if (!phoneSaved) throw new Error('WhatsApp number was not saved. Please try again.');
            phoneWriteSucceeded = true;
          }
          if (newPhone) {
            try { localStorage.setItem('qs_seller_phone', newPhone); } catch (_) {}
          }
          if (storeUpgradeFlow) {
            const { data: publicSlug, error: slugError } = await sb.rpc('qs_get_or_create_public_slug');
            if (slugError) throw slugError;
            if (typeof publicSlug !== 'string' || !/^[a-z0-9]+$/.test(publicSlug)) {
              throw new Error('QuickShop could not create your store link. Please try again.');
            }
            slugCreated = true;
            const storeUrl = window.location.origin + '/' + encodeURIComponent(publicSlug);
            const existingPhoneStatus = normalizeQuickShopWhatsAppPhone(loadedStoreProfile && loadedStoreProfile.phone_number);
            const hasPhone = !!newPhone || existingPhoneStatus.valid;
            storeUpgradeFlow = false;
            toast('Your store link is ready ✓');
            renderSettingsPanel();
            showStoreUpgradeLinkCard(storeUrl, hasPhone);
            return;
          }

          toast('Account updated ✓', 'success');
          renderSettingsPanel();
        } catch (e) {
          errlog('account save', e);
          let failureMessage = e.message || 'unknown error';
          if (profileWriteSucceeded && newPhone && !phoneWriteSucceeded) {
            failureMessage = 'Your business details were saved, but the WhatsApp number was not. Please retry the number.';
          } else if (storeUpgradeFlow && profileWriteSucceeded && phoneWriteSucceeded && !slugCreated) {
            failureMessage = 'Your details were saved, but QuickShop could not create the store link yet. Tap the button again to retry.';
          }
          toast('Failed to save: ' + failureMessage, 'error');
        } finally {
          accountSaveBtn.disabled = false;
          accountSaveBtn.textContent = storeUpgradeFlow ? 'Retry store link creation' : 'Save Changes';
        }
      });
    }

    // Wire About button → overlay
    // Overlay is built once on document.body so position:fixed is never
    // broken by a CSS transform on a parent (.panel.active has panelEnter
    // animation which previously created a stacking context and trapped
    // the fixed overlay inside the panel bounds).
    const aboutBtn = settingsPanel.querySelector('#qs-about-btn');

    function buildAboutOverlay() {
      const existing = document.getElementById('qs-about-overlay');
      if (existing) return existing;

      const ov = document.createElement('div');
      ov.id = 'qs-about-overlay';
      ov.style.cssText = 'position:fixed;inset:0;z-index:9999;' +
        'background:var(--bg-obsidian);' +
        'transform:translateY(100%);' +
        'transition:transform .32s cubic-bezier(.16,1,.3,1);' +
        'display:flex;flex-direction:column;overflow:hidden;';

      const hdr = document.createElement('div');
      hdr.style.cssText = 'display:flex;align-items:center;gap:10px;padding:14px 16px;' +
        'border-bottom:1px solid var(--border-glass);flex-shrink:0;';
      const backBtn = document.createElement('button');
      backBtn.id = 'qs-about-back';
      backBtn.type = 'button';
      backBtn.textContent = '\u2190 Back';
      backBtn.style.cssText = 'background:var(--settings-row-icon-bg);border:1px solid var(--border-glass);border-radius:10px;' +
        'color:var(--text-primary);font-size:13px;font-weight:600;cursor:pointer;padding:7px 14px;' +
        '-webkit-tap-highlight-color:transparent;';
      backBtn.addEventListener('click', function () { ov.style.transform = 'translateY(100%)'; });
      const hdrTitle = document.createElement('span');
      hdrTitle.style.cssText = 'font-size:15px;font-weight:700;color:var(--text-primary);';
      hdrTitle.textContent = 'About';
      hdr.appendChild(backBtn);
      hdr.appendChild(hdrTitle);
      ov.appendChild(hdr);

      const body = document.createElement('div');
      body.style.cssText = 'flex:1;overflow-y:auto;-webkit-overflow-scrolling:touch;padding:32px 24px 40px;';

      // Hero — all hardcoded copy, no user data
      const hero = document.createElement('div');
      hero.style.cssText = 'text-align:center;margin-bottom:28px;';
      const bolt = document.createElement('div');
      bolt.style.cssText = 'font-size:52px;margin-bottom:10px;';
      bolt.textContent = '\u26A1';
      const appName = document.createElement('div');
      appName.style.cssText = 'font-size:26px;font-weight:900;color:var(--text-primary);letter-spacing:-.5px;margin-bottom:4px;';
      appName.textContent = 'QuickShop';
      const ver = document.createElement('div');
      ver.style.cssText = 'font-size:12px;color:var(--text-muted);font-weight:600;letter-spacing:.4px;text-transform:uppercase;';
      ver.textContent = 'Version 2.5';
      hero.appendChild(bolt); hero.appendChild(appName); hero.appendChild(ver);
      body.appendChild(hero);

      const tag = document.createElement('div');
      tag.style.cssText = 'font-size:15px;line-height:1.75;color:var(--text-secondary);margin-bottom:24px;text-align:center;';
      tag.textContent = 'Your shop. Your profits. In your pocket.';
      body.appendChild(tag);

      const desc = document.createElement('div');
      desc.style.cssText = 'font-size:13.5px;line-height:1.8;color:var(--text-muted);margin-bottom:32px;';
      desc.textContent = 'Built for traders who work in the real world \u2014 market sellers, boutique owners, ' +
        'fragrance vendors. Manage your stock, record your sales, and share a catalog ' +
        'your customers can order from directly on WhatsApp. ' +
        'Works offline. No app install needed. No subscription required.';
      body.appendChild(desc);

      const sup = document.createElement('div');
      sup.style.cssText = 'border-top:1px solid var(--border-glass);padding-top:24px;margin-bottom:24px;';
      const supLabel = document.createElement('div');
      supLabel.style.cssText = 'font-size:11px;font-weight:700;letter-spacing:.6px;text-transform:uppercase;color:var(--text-muted);margin-bottom:14px;';
      supLabel.textContent = 'Support';
      sup.appendChild(supLabel);

      const contactBtn = document.createElement('button');
      contactBtn.id = 'qs-contact-dev-btn';
      contactBtn.type = 'button';
      contactBtn.style.cssText = 'width:100%;display:flex;align-items:center;gap:14px;' +
        'background:rgba(37,211,102,0.1);border:1px solid rgba(37,211,102,0.25);' +
        'border-radius:14px;padding:14px 16px;cursor:pointer;-webkit-tap-highlight-color:transparent;text-align:left;';
      const icon = document.createElement('span');
      icon.style.cssText = 'font-size:24px;flex-shrink:0;';
      icon.textContent = '\uD83D\uDCAC'; // 💬
      const ctxt = document.createElement('div');
      const ctitle = document.createElement('div');
      ctitle.style.cssText = 'font-size:14px;font-weight:700;color:#25d366;margin-bottom:2px;';
      ctitle.textContent = 'Contact Developer';
      const csub = document.createElement('div');
      csub.style.cssText = 'font-size:12px;color:var(--text-muted);line-height:1.5;';
      csub.textContent = 'WhatsApp Moses directly for support, feedback, or questions';
      ctxt.appendChild(ctitle); ctxt.appendChild(csub);
      contactBtn.appendChild(icon); contactBtn.appendChild(ctxt);
      contactBtn.addEventListener('click', function () {
        const msg = encodeURIComponent(
          'Hello Moses,' +
          '\n\nI am a QuickShop vendor reaching out for support.' +
          '\n\nMy name: \nMy store: \nIssue / feedback: ' +
          '\n\nThank you.'
        );
        window.open('https://wa.me/2348112439876?text=' + msg, '_blank', 'noopener,noreferrer');
      });
      sup.appendChild(contactBtn);
      body.appendChild(sup);

      const footer = document.createElement('div');
      footer.style.cssText = 'border-top:1px solid var(--border-glass);padding-top:20px;text-align:center;';
      const fcopy = document.createElement('div');
      fcopy.style.cssText = 'font-size:12px;color:var(--text-muted);line-height:1.8;';
      fcopy.textContent = '\u00A9 2026 Moses Olayinka Ogundahunsi';
      const flink = document.createElement('div');
      flink.style.cssText = 'color:var(--brand-text);font-weight:600;';
      flink.textContent = 'quickshopper.vercel.app';
      footer.appendChild(fcopy); footer.appendChild(flink);
      body.appendChild(footer);
      ov.appendChild(body);

      document.body.appendChild(ov);
      return ov;
    }

    if (aboutBtn) {
      aboutBtn.addEventListener('click', function () {
        const ov = buildAboutOverlay();
        ov.style.transform = 'translateY(0)';
        const back = document.getElementById('qs-about-back');
        if (back) setTimeout(function() { back.focus(); }, 320);
      });
    }
    // Wire install button
    const installBtn = settingsPanel.querySelector('#qs-install-btn');
    const installSub = settingsPanel.querySelector('#qs-install-sub');
    if (installBtn) {
      function updateInstallBtn() {
        if (window.__QS_INSTALL_PROMPT) {
          installBtn.disabled = false;
          installBtn.style.opacity = '1';
          if (installSub) installSub.textContent = 'Add QuickShop to your home screen';
        } else {
          installBtn.disabled = false;
          installBtn.style.opacity = '0.6';
          if (installSub) installSub.textContent = 'Use browser menu → Add to Home Screen';
        }
      }
      updateInstallBtn();
      window.addEventListener('beforeinstallprompt', updateInstallBtn);
      installBtn.addEventListener('click', async function () {
        const prompt = window.__QS_INSTALL_PROMPT;
        if (!prompt) {
          toast('Tap your browser menu → "Add to Home Screen"', 'info', 4000);
          return;
        }
        try {
          await prompt.prompt();
          const choice = await prompt.userChoice;
          if (choice.outcome === 'accepted') {
            window.__QS_INSTALL_PROMPT = null;
            toast('QuickShop installed ✓', 'success');
            renderSettingsPanel();
          }
        } catch (e) { errlog('install prompt failed', e); }
      });
    }

    // Wire demo / clear / logout
    initDemoAndSettingsHandlers();

    // Render categories into the store drawer slot
    renderCategoryEditor();

    // ── Activation payment claim — server-verified, never self-activates ───
    (async function renderActivationPaymentStatus() {
      const _u = getUser();
      const _sb = getClient();
      const _body = settingsPanel.querySelector('#qs-activation-payment-body');
      if (!_u || !_sb || !_body) return;

      function makeClaimRequestId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
          return window.crypto.randomUUID();
        }
        const bytes = new Uint8Array(16);
        if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
          window.crypto.getRandomValues(bytes);
        } else {
          for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' +
          hex.slice(16, 20) + '-' + hex.slice(20);
      }

      function showStatus(message, kind) {
        _body.replaceChildren();
        const note = document.createElement('div');
        note.style.cssText = 'font-size:13px;line-height:1.55;color:' +
          (kind === 'success' ? 'var(--money-text)' : kind === 'error' ? 'var(--danger)' : 'var(--text-muted)') + ';';
        note.textContent = message;
        _body.appendChild(note);
      }

      function addClaimButton(label, disabled) {
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'save-btn';
        button.style.cssText = 'width:100%;margin-top:12px;padding:12px;border-radius:12px;font-weight:750;';
        button.textContent = label;
        button.disabled = !!disabled;
        _body.appendChild(button);
        return button;
      }

      try {
        const [profileResult, claimsResult] = await Promise.all([
          _sb.rpc('qs_get_my_activation_status_v2'),
          _sb.rpc('qs_get_my_payment_claims_v2')
        ]);
        if (profileResult.error) throw profileResult.error;
        if (claimsResult.error) throw claimsResult.error;
        const profileRows = Array.isArray(profileResult.data) ? profileResult.data : [];
        const profile = profileRows[0] || {};
        const claims = Array.isArray(claimsResult.data) ? claimsResult.data : [];
        claims.sort(function (a, b) { return new Date(b.claimed_at || 0) - new Date(a.claimed_at || 0); });
        const latest = claims[0] || null;

        if (profile.is_active || profile.is_founder) {
          showStatus('Your store is active. No activation payment claim is needed.', 'success');
          return;
        }

        if (latest && String(latest.status || '').toLowerCase() === 'pending') {
          showStatus('Payment claim submitted · Awaiting admin verification. Your store will activate only after the transfer is confirmed.', 'success');
          const submitted = document.createElement('div');
          submitted.style.cssText = 'font-size:11px;color:var(--text-muted);margin-top:6px;';
          submitted.textContent = latest.claimed_at
            ? 'Submitted ' + new Date(latest.claimed_at).toLocaleString()
            : 'Your claim is in the review queue.';
          _body.appendChild(submitted);
          return;
        }

        if (latest && String(latest.status || '').toLowerCase() === 'rejected') {
          showStatus('Your previous payment claim was not approved. If you have completed the transfer, you can submit a new claim for review.', 'error');
        } else {
          showStatus('After transferring the ₦1,500 activation fee, submit a claim here. This only notifies QuickShop; it does not activate your store automatically.');
        }

        const claimButton = addClaimButton('I’ve transferred ₦1,500', false);
        claimButton.addEventListener('click', async function () {
          if (claimButton.disabled) return;
          claimButton.disabled = true;
          claimButton.textContent = 'Submitting claim…';
          try {
            const { data, error } = await _sb.rpc('qs_submit_payment_claim_v2', {
              p_claim_kind: 'activation',
              p_client_request_id: makeClaimRequestId()
            });
            if (error) throw error;
            const row = Array.isArray(data) ? data[0] : data;
            if (!row || !row.id || String(row.status || '').toLowerCase() !== 'pending') {
              throw new Error('QuickShop did not confirm that the payment claim was saved.');
            }
            showStatus('Payment claim submitted · Awaiting admin verification. Your store will activate only after the transfer is confirmed.', 'success');
            const submitted = document.createElement('div');
            submitted.style.cssText = 'font-size:11px;color:var(--text-muted);margin-top:6px;';
            submitted.textContent = 'Submitted ' + new Date(row.claimed_at || Date.now()).toLocaleString();
            _body.appendChild(submitted);
          } catch (err) {
            showStatus('Could not submit the payment claim: ' + String(err && err.message || 'Please try again.'), 'error');
            const retry = addClaimButton('Try again', false);
            retry.addEventListener('click', function () { renderActivationPaymentStatus(); });
          }
        });
      } catch (err) {
        showStatus('Activation status is temporarily unavailable. Refresh Settings and try again. ' +
          String(err && err.message || ''), 'error');
      }
    })();

    // ── Referral dashboard — async, non-blocking ──────────────────────────
    // Uses the payout-batch ledger as the source of truth. Reserved referrals
    // are excluded from the next milestone without deleting historical rows.
    // Payout requests use the database RPC so batch creation + referral
    // reservation happen atomically and concurrent clicks cannot double-claim.
    (async function renderReferralDashboard() {
      const _u = getUser();
      const _sb = getClient();
      const _body = settingsPanel.querySelector('#qs-referral-body');
      if (!_u || !_sb || !_body) return;

      const MILESTONE = 10;
      const AMOUNT_PER = 500;

      function makeRequestId() {
        if (window.crypto && typeof window.crypto.randomUUID === 'function') {
          return window.crypto.randomUUID();
        }
        const bytes = new Uint8Array(16);
        if (window.crypto && typeof window.crypto.getRandomValues === 'function') {
          window.crypto.getRandomValues(bytes);
        } else {
          for (let i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
        return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-' + hex.slice(12, 16) + '-' +
          hex.slice(16, 20) + '-' + hex.slice(20);
      }

      async function ensurePayoutActivityLog(batch) {
        if (!batch || !batch.id) return null;
        // Stable ID makes logging idempotent. The dashboard retries this upsert
        // on later opens if the payout RPC succeeded but this separate write failed.
        const logId = 'payoutreq_' + String(batch.id).replace(/-/g, '');
        const amount = Number(batch.amount_ngn) || 0;
        const count = Number(batch.referral_count) || MILESTONE;
        const logRow = {
          id: logId,
          user_id: _u.id,
          action: 'Payout requested',
          details: 'Referral payout requested: ₦' + amount.toLocaleString('en-NG') +
            ' for ' + count + ' referrals. Request ID: ' + batch.id,
          performed_by: String(_u.email || _u.user_metadata && (_u.user_metadata.full_name || _u.user_metadata.name) || _u.id).slice(0, 100),
          created_at: batch.requested_at || new Date().toISOString()
        };
        // Keep the visible in-app Activity Log in sync immediately. The same
        // stable ID is used for the cloud row, so saveState's upsert cannot
        // create a duplicate if the direct audit write is retried.
        if (!Array.isArray(state.logs)) state.logs = [];
        if (!state.logs.some(entry => entry.id === logId)) {
          state.logs.unshift({
            id: logId,
            ts: new Date(logRow.created_at).getTime(),
            action: logRow.action,
            details: logRow.details,
            user: logRow.performed_by
          });
          state.logs = state.logs.slice(0, 200);
          saveState();
        }
        const { error } = await _sb.from('audit_logs').upsert(logRow, {
          onConflict: 'id',
          ignoreDuplicates: true
        });
        if (error) throw error;
        return logRow;
      }

      try {
        const [refResult, itemResult, batchResult] = await Promise.all([
          _sb.from('referrals')
            .select('id, status, amount, created_at')
            .eq('referrer_id', _u.id),
          _sb.from('referral_payout_items')
            .select('referral_id'),
          _sb.from('referral_payout_batches')
            .select('id, status, referral_count, amount_ngn, requested_at, paid_at')
            .eq('user_id', _u.id)
            .order('requested_at', { ascending: false })
        ]);

        if (refResult.error) throw refResult.error;
        if (itemResult.error) throw itemResult.error;
        if (batchResult.error) throw batchResult.error;

        const rows = Array.isArray(refResult.data) ? refResult.data : [];
        const reservedIds = new Set((itemResult.data || []).map(item => item.referral_id));
        const batches = Array.isArray(batchResult.data) ? batchResult.data : [];
        const eligible = rows.filter(r => r.status === 'earned' && !reservedIds.has(r.id));
        const pendingBatch = batches.find(b => b.status === 'pending' || b.status === 'details_requested') || null;
        const eligibleCount = eligible.length;
        const cycleCount = Math.min(eligibleCount, MILESTONE);
        const earningsNgn = eligible.reduce((sum, row) => sum + (Number(row.amount) || AMOUNT_PER), 0);
        const nextBatchAmount = eligible.slice(0, MILESTONE)
          .reduce((sum, row) => sum + (Number(row.amount) || AMOUNT_PER), 0);
        const canRequest = eligibleCount >= MILESTONE && !pendingBatch && nextBatchAmount === 5000;

        // Repair any missed activity-log write from a prior successful request.
        // One deterministic audit-log ID per batch prevents duplicate entries.
        for (const batch of batches) {
          try { await ensurePayoutActivityLog(batch); }
          catch (logError) { errlog('payout activity log sync failed', logError); }
        }

        _body.innerHTML = '';

        const stats = document.createElement('div');
        stats.style.cssText = 'display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:14px;';

        function statCard(label, value, accent) {
          const card = document.createElement('div');
          card.style.cssText = 'background:var(--card-glass);border:1px solid var(--border-glass);border-radius:16px;padding:14px 16px;';
          const valueEl = document.createElement('div');
          valueEl.style.cssText = 'font-size:22px;font-weight:800;color:' + accent + ';letter-spacing:-0.5px;margin-bottom:3px;';
          valueEl.textContent = value;
          const labelEl = document.createElement('div');
          labelEl.style.cssText = 'font-size:11px;font-weight:600;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.5px;';
          labelEl.textContent = label;
          card.appendChild(valueEl);
          card.appendChild(labelEl);
          return card;
        }

        const currentCycleStat = statCard('Current cycle', cycleCount + ' / ' + MILESTONE, '#a78bfa');
        const availableBalanceStat = statCard('Available balance', '₦' + earningsNgn.toLocaleString('en-NG'), 'var(--money-text)');
        stats.appendChild(currentCycleStat);
        stats.appendChild(availableBalanceStat);
        _body.appendChild(stats);

        const progressWrap = document.createElement('div');
        progressWrap.style.cssText = 'margin-bottom:14px;';
        const progressLbl = document.createElement('div');
        progressLbl.style.cssText = 'display:flex;justify-content:space-between;font-size:11px;color:var(--text-muted);margin-bottom:6px;font-weight:600;';
        const progressLeft = document.createElement('span');
        progressLeft.textContent = cycleCount >= MILESTONE
          ? '🎉 Milestone reached!'
          : (MILESTONE - cycleCount) + ' more eligible referral' + (MILESTONE - cycleCount === 1 ? '' : 's') + ' to unlock payout';
        const progressRight = document.createElement('span');
        progressRight.textContent = cycleCount + ' / ' + MILESTONE;
        progressLbl.appendChild(progressLeft);
        progressLbl.appendChild(progressRight);

        const track = document.createElement('div');
        track.style.cssText = 'height:6px;background:var(--border-glass);border-radius:99px;overflow:hidden;';
        const fill = document.createElement('div');
        const fillPct = Math.min(100, Math.round((cycleCount / MILESTONE) * 100));
        fill.style.cssText = 'height:100%;width:' + fillPct + '%;border-radius:99px;background:linear-gradient(90deg,#7c3aed,#a78bfa);transition:width 0.4s ease;';
        track.appendChild(fill);
        progressWrap.appendChild(progressLbl);
        progressWrap.appendChild(track);
        _body.appendChild(progressWrap);

        const linkRow = document.createElement('div');
        linkRow.style.cssText = 'background:rgba(99,102,241,0.07);border:1px solid rgba(99,102,241,0.18);border-radius:12px;padding:12px 14px;margin-bottom:14px;';
        const linkLabel = document.createElement('div');
        linkLabel.style.cssText = 'font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:0.5px;margin-bottom:6px;';
        linkLabel.textContent = 'Your Referral Link';
        const linkVal = document.createElement('div');
        linkVal.style.cssText = 'font-size:12px;color:#a78bfa;word-break:break-all;line-height:1.5;cursor:pointer;';
        let refUrl = window.location.origin + '/?ref=' + encodeURIComponent(_u.id);
        try {
          const { data: shortCode, error: shortCodeError } = await _sb.rpc('get_my_referral_code');
          if (!shortCodeError && typeof shortCode === 'string' && /^[0-9a-f]{16}$/.test(shortCode)) {
            refUrl = window.location.origin + '/r/' + shortCode;
          }
        } catch (_) {}
        linkVal.textContent = refUrl;
        linkVal.title = 'Tap to copy';
        linkVal.addEventListener('click', function () {
          try {
            navigator.clipboard.writeText(refUrl).then(function () {
              toast('Referral link copied ✓', 'success');
            }).catch(function () {
              toast('Copy failed — long-press to copy manually', 'error');
            });
          } catch (_) { toast('Copy failed — long-press to copy manually', 'error'); }
        });
        linkRow.appendChild(linkLabel);
        linkRow.appendChild(linkVal);
        _body.appendChild(linkRow);

        const payBtn = document.createElement('button');
        payBtn.type = 'button';
        payBtn.style.cssText = 'width:100%;padding:13px;border-radius:16px;border:0;font-size:14px;font-weight:700;cursor:pointer;transition:opacity 0.2s,transform 0.1s;' +
          (canRequest
            ? 'background:var(--money-fill);color:#fff;box-shadow:var(--shadow-emerald);'
            : 'background:var(--card-glass);color:var(--text-muted);cursor:not-allowed;border:1px solid var(--border-glass);');

        if (pendingBatch) {
          payBtn.textContent = '⏳ Payout Request Pending';
          payBtn.disabled = true;
        } else if (eligibleCount < MILESTONE) {
          payBtn.textContent = 'Request Payout (need ' + (MILESTONE - eligibleCount) + ' more referrals)';
          payBtn.disabled = true;
        } else if (nextBatchAmount !== 5000) {
          payBtn.textContent = 'Payout requires admin review';
          payBtn.disabled = true;
        } else {
          payBtn.textContent = '💸 Request Payout — ₦5,000';
          payBtn.disabled = false;
        }

        payBtn.addEventListener('click', async function () {
          if (!canRequest) return;
          payBtn.disabled = true;
          payBtn.textContent = 'Submitting…';
          let submitted = false;
          try {
            const clientRequestId = makeRequestId();
            const { data, error } = await _sb.rpc('qs_request_referral_payout_v2', {
              p_client_request_id: clientRequestId
            });
            if (error) throw error;
            const batch = Array.isArray(data) ? data[0] : data;
            if (!batch || !batch.id) throw new Error('Payout request returned no batch details');
            submitted = true;

            // Request RPC reserves this cycle's 10 referrals atomically.
            // A separate audit write is retried on next dashboard open if needed.
            try {
              await ensurePayoutActivityLog(batch);
            } catch (logError) {
              errlog('payout request saved but activity log sync failed', logError);
              toast('Payout requested; activity log will retry syncing.', 'warning');
            }

            toast('Payout requested ✓ We’ll process it shortly.', 'success');
            // Rebuild from server state so reserved referrals no longer count.
            // A page reload is intentionally avoided to preserve the vendor's view.
            const [freshRefs, freshItems, freshBatches] = await Promise.all([
              _sb.from('referrals').select('id,status,amount,created_at').eq('referrer_id', _u.id),
              _sb.from('referral_payout_items').select('referral_id'),
              _sb.from('referral_payout_batches').select('id,status,referral_count,amount_ngn,requested_at,paid_at').eq('user_id', _u.id).order('requested_at', { ascending: false })
            ]);
            if (freshRefs.error) throw freshRefs.error;
            if (freshItems.error) throw freshItems.error;
            if (freshBatches.error) throw freshBatches.error;
            // Re-enter this isolated dashboard renderer with fresh authoritative state.
            // Avoid recursive render by updating the progress and button in-place.
            const reserved = new Set((freshItems.data || []).map(item => item.referral_id));
            const remaining = (freshRefs.data || []).filter(r => r.status === 'earned' && !reserved.has(r.id));
            const remainingCount = remaining.length;
            const remainingCycleCount = Math.min(remainingCount, MILESTONE);
            const remainingAmount = remaining.reduce((sum, row) => sum + (Number(row.amount) || AMOUNT_PER), 0);
            const cycleValue = currentCycleStat.firstElementChild;
            const balanceValue = availableBalanceStat.firstElementChild;
            if (cycleValue) cycleValue.textContent = remainingCycleCount + ' / ' + MILESTONE;
            if (balanceValue) balanceValue.textContent = '₦' + remainingAmount.toLocaleString('en-NG');
            progressLeft.textContent = remainingCycleCount >= MILESTONE
              ? '🎉 Milestone reached!'
              : (MILESTONE - remainingCycleCount) + ' more eligible referral' + (MILESTONE - remainingCycleCount === 1 ? '' : 's') + ' to unlock payout';
            progressRight.textContent = remainingCycleCount + ' / ' + MILESTONE;
            fill.style.width = Math.min(100, Math.round((remainingCycleCount / MILESTONE) * 100)) + '%';
            payBtn.textContent = '⏳ Payout Request Pending';
            payBtn.disabled = true;
            payBtn.style.background = 'var(--card-glass)';
            payBtn.style.color = 'var(--text-muted)';
            payBtn.style.boxShadow = 'none';
            payBtn.style.border = '1px solid var(--border-glass)';
          } catch (e) {
            errlog('payout request failed', e);
            if (!submitted) {
              toast('Failed to submit request: ' + (e.message || 'unknown'), 'error');
              payBtn.disabled = false;
              payBtn.textContent = '💸 Request Payout — ₦5,000';
            } else {
              // The request already succeeded; do not present it as a failed request
              // just because refreshing the display encountered a network error.
              toast('Payout requested; refresh to update cycle progress.', 'warning');
            }
          }
        });

        _body.appendChild(payBtn);

        const note = document.createElement('div');
        note.style.cssText = 'font-size:11px;color:var(--text-muted);text-align:center;margin-top:8px;line-height:1.5;';
        note.textContent = 'Every vendor who signs up and gets activated earns you ₦500. Referrals included in a payout request are reserved and do not count toward your next cycle.';
        _body.appendChild(note);

        // Compact request history makes the activity visible even if the separate
        // audit-log sync is temporarily unavailable.
        if (batches.length) {
          const historyWrap = document.createElement('div');
          historyWrap.style.cssText = 'margin-top:16px;';
          const historyTitle = document.createElement('div');
          historyTitle.style.cssText = 'font-size:11px;font-weight:700;color:var(--text-muted);text-transform:uppercase;letter-spacing:.5px;margin-bottom:8px;';
          historyTitle.textContent = 'Payout activity';
          historyWrap.appendChild(historyTitle);
          batches.slice(0, 5).forEach(batch => {
            const row = document.createElement('div');
            row.style.cssText = 'display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--border-glass);font-size:12px;';
            const left = document.createElement('div');
            const label = document.createElement('div');
            label.style.cssText = 'font-weight:700;color:var(--text-primary);';
            label.textContent = batch.status === 'paid' ? 'Payout paid' :
              batch.status === 'cancelled' ? 'Payout cancelled' :
              batch.status === 'details_requested' ? 'Payout details requested' : 'Payout requested';
            const date = document.createElement('div');
            date.style.cssText = 'color:var(--text-muted);margin-top:3px;';
            date.textContent = batch.requested_at ? new Date(batch.requested_at).toLocaleString() : '';
            left.appendChild(label);
            left.appendChild(date);
            const amount = document.createElement('div');
            amount.style.cssText = 'font-weight:700;white-space:nowrap;color:var(--text-primary);';
            amount.textContent = '₦' + (Number(batch.amount_ngn) || 0).toLocaleString('en-NG');
            row.appendChild(left);
            row.appendChild(amount);
            historyWrap.appendChild(row);
          });
          _body.appendChild(historyWrap);
        }

      } catch (e) {
        errlog('renderReferralDashboard', e);
        if (_body) {
          _body.innerHTML = '';
          const errDiv = document.createElement('div');
          errDiv.style.cssText = 'font-size:12px;color:var(--text-muted);padding:8px 0;';
          const permissionFailure = e && (e.code === '42501' || /permission denied/i.test(String(e.message || '')));
          errDiv.textContent = permissionFailure
            ? 'Referral payout access is not configured correctly. Please contact support.'
            : 'Could not load referral data. Please refresh and try again.';
          _body.appendChild(errDiv);
        }
      }
    })();
    // ── End referral dashboard ────────────────────────────────────────────

    // Wire Share Catalog action button — calls share-catalog.js handleShareClick directly
    const actionShareBtn = settingsPanel.querySelector('#qs-action-share');
    if (actionShareBtn) {
      actionShareBtn.addEventListener('click', function () {
        // share-catalog.js exposes window.__QS_SHARE_CLICK for direct invocation
        if (typeof window.__QS_SHARE_CLICK === 'function') {
          window.__QS_SHARE_CLICK();
        } else if (typeof window.renderShareButton === 'function') {
          // Fallback: render the original button into a hidden container and click it
          const tmp = document.createElement('div');
          tmp.style.cssText = 'position:absolute;left:-9999px;pointer-events:none;';
          document.body.appendChild(tmp);
          window.renderShareButton(tmp);
          const btn = tmp.querySelector('button');
          if (btn) btn.click();
          setTimeout(function() { tmp.remove(); }, 5000);
        }
      });
    }

    // Load tagline into textarea (non-blocking)
    const u = getUser();
    if (u) {
      const taglineInput = settingsPanel.querySelector('#qs-tagline-input');
      if (taglineInput && !taglineInput.value) {
        getClient() && getClient().from('profiles')
          .select('tagline').eq('id', u.id).maybeSingle()
          .then(function(r) {
            if (r.data && r.data.tagline && taglineInput) {
              taglineInput.value = r.data.tagline;
            }
          }).catch(function(){});
      }
    }

    // ── Status badge: reflect real network state ──────────────────────
    function updateStatusBadge() {
      const badge = settingsPanel.querySelector('#qs-sp-status-badge');
      if (!badge) return;
      const txtEl = badge.querySelector('.qs-sp-badge-text');
      if (navigator.onLine) {
        badge.className = 'qs-sp-badge online';
        if (txtEl) txtEl.textContent = 'Online';
      } else {
        badge.className = 'qs-sp-badge offline';
        if (txtEl) txtEl.textContent = 'Offline';
      }
    }
    updateStatusBadge();
    // Store references so we can remove listeners if panel re-renders
    if (window._qsBadgeOnline)  window.removeEventListener('online',  window._qsBadgeOnline);
    if (window._qsBadgeOffline) window.removeEventListener('offline', window._qsBadgeOffline);
    window._qsBadgeOnline  = updateStatusBadge;
    window._qsBadgeOffline = updateStatusBadge;
    window.addEventListener('online',  window._qsBadgeOnline);
    window.addEventListener('offline', window._qsBadgeOffline);

    } catch(e) { errlog('renderSettingsPanel', e); const el=$('settingsPanel'); if(el){el.innerHTML='';const d=document.createElement('div');d.className='small';d.style.cssText='padding:20px;text-align:center;';d.textContent='Settings failed to load — pull to refresh.';el.appendChild(d);} }
  }




  // ═══════════════════════════════════════════════════════════════════════════
  // §17  APP BOOTSTRAP — initAppUI, boot sequence, visibility, back button
  // ═══════════════════════════════════════════════════════════════════════════
  function initAppUI() {
    try {
      renderChips(); renderProducts(); renderInventory(); renderDashboard(); renderNotes();
      {
        // Restore the last active view from sessionStorage even when the HTML
        // shell already marks Home as active. The static Home class is only the
        // safe first-paint fallback; it must not override a vendor's persisted
        // panel on refresh.
        const _TAB_VALID = ['home', 'inventory', 'reports', 'notes', 'settings'];
        let restoredView = 'home';
        try {
          const saved = sessionStorage.getItem('qs_active_view');
          if (saved && _TAB_VALID.includes(saved)) restoredView = saved;
        } catch(_) {}

        const activePanel = document.querySelector('.panel.active');
        const activeView = activePanel ? String(activePanel.id || '').replace(/Panel$/, '') : '';
        if (activeView !== restoredView) {
          setActiveView(restoredView, false);
        } else {
          _prevViewName = restoredView;
        }

        // Seed the history stack with the restored view so the back button
        // has at least one entry to pop before trying to exit.
        // The app shell also boots on public landing/auth screens before Supabase resolves.
        // Only an authenticated session may claim this history entry as a vendor view.
        try {
          if (localStorage.getItem('qs_session_active') === 'true') {
            history.replaceState(mergeVendorHistoryState(restoredView), '', window.location.href);
          }
        } catch(_) {}
      }
      showLoading(false);
      const modalBackdrop = $('modalBackdrop');
      if (modalBackdrop) modalBackdrop.style.display = 'none';
      const barcodeScannerModal = $('barcodeScannerModal');
      if (barcodeScannerModal) barcodeScannerModal.style.display = 'none';
      const inventoryInsightView = $('inventoryInsightView');
      if (inventoryInsightView) inventoryInsightView.style.display = 'none';
      const smartScannerModal = $('smartScannerModal');
      if (smartScannerModal) smartScannerModal.style.display = 'none';
      const confirmModalBackdrop = $('confirmModalBackdrop');
      if (confirmModalBackdrop) confirmModalBackdrop.style.display = 'none';
      const fullAuditLogModal = $('fullAuditLogModal');
      if (fullAuditLogModal) fullAuditLogModal.style.display = 'none';
      // FIX 9: applyBottomPadding() call removed — CSS handles it now
    } catch (e) { errlog('initAppUI failed', e); }
  }

  loadLocalData(localStorage.getItem('qs_last_user_id') || null);
  if (localStorage.getItem('qs_session_active') === 'true') document.body.classList.add('mode-app');

  initThemeToggle();
  initPullToRefresh();
  initKeyboardDetection();
  initKeyboardShortcuts();
  initConfirmModal();
  initAuthHandlers();
  initOnlineOfflineHandlers();
  // inventory functions (scanner, form, image, list, CSV) now live in inventory.js
  // inventory.js calls initAll() after window.__QS_APP is ready
  initProductListHandlers();
  initModalHandlers();
  initAuditLogHandlers();
  initNotesHandlers();
  initDemoAndSettingsHandlers();
  initNavigationHandlers();
  initReportsHandlers();
  initInsightsHandlers();
  initSearchHandler();

  document.addEventListener('touchstart', handleTouchStart, { passive: true });
  document.addEventListener('touchmove', handleTouchMove, { passive: true });
  document.addEventListener('touchend', handleTouchEnd, { passive: true });

  // ── Flush pending local state write on page hide ──────────────────────────
  // If _scheduleLocalPersist() fired but the 80 ms timer hasn't elapsed yet,
  // force a synchronous write now. Mobile browsers kill the page without
  // firing beforeunload, but pagehide and visibilitychange=hidden are reliable.
  window.addEventListener('pagehide', _flushLocalState);

  // ── Visibility change: suppress full reload UX on short background trips ──
  // When the vendor minimises the app to check WhatsApp and returns, the
  // browser fires visibilitychange. If the last sync was recent (< 5 min)
  // we skip re-syncing — data is fresh and the loading spinner is unnecessary.
  // If the tab was discarded and reloaded (cold resume), _lastSyncAt is 0
  // so the threshold is not met and a normal sync runs.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'hidden') { _flushLocalState(); return; }
    const SYNC_THROTTLE_MS = 5 * 60 * 1000; // 5 minutes
    if (Date.now() - _lastSyncAt < SYNC_THROTTLE_MS) return; // recent sync — skip
    const user = currentUser;
    if (user && navigator.onLine) {
      syncCloudData(user).catch(function(e) { errlog('visibilitychange sync failed', e); });
    }
  });

  // ── Back button / system back gesture interception ─────────────────────────
  // Without this, pressing the Android back button or swiping back exits the
  // app immediately because the history stack is empty.
  //
  // Strategy:
  //   • setActiveView() pushes a history entry on every panel navigation so
  //     there is always something to pop before the browser exits.
  //   • When the stack is exhausted (state is null or qsView is 'home' and
  //     we are already on Home), we show a "press back again to exit" toast.
  //     A second back press within 2 seconds exits naturally.
  //   • When a modal or the add-form is open, back closes it instead.
  let _backPressedOnce = false;
  let _backPressTimer  = null;

  window.addEventListener('popstate', async function (e) {
    const modalOpen = document.querySelector('.modal-backdrop[style*="flex"]') ||
                      document.querySelector('#modalBackdrop[style*="flex"]') ||
                      document.querySelector('#confirmModalBackdrop[style*="flex"]');
    if (modalOpen) {
      hideModal();
      try { history.pushState(mergeVendorHistoryState(_prevViewName || 'home'), '', window.location.href); } catch(_) {}
      return;
    }

    const addFormOpen = document.getElementById('addProductWorkspace') &&
                        document.getElementById('addProductWorkspace').style.display !== 'none';
    if (addFormOpen) {
      hideAddForm();
      try { history.pushState(mergeVendorHistoryState(_prevViewName || 'home'), '', window.location.href); } catch(_) {}
      return;
    }

    // Every vendor view, including Home, is restored from its own history entry.
    // A history restoration must never push a duplicate entry.
    const targetView = e.state && e.state.qsView;
    if (targetView && _TAB_ORDER.includes(targetView)) {
      setActiveView(targetView, false, true);
      return;
    }

    // A non-vendor entry is the authenticated app's exit boundary.
    if (currentUser && document.body.classList.contains('mode-app')) {
      const signedOut = await requestSignOut();
      if (!signedOut) {
        // If Back closed the confirmation modal, its own handler has already
        // restored the vendor entry. Avoid pushing a duplicate history entry.
        const currentState = history.state;
        if (!(currentState && currentState.qsVendorApp && currentState.qsView)) {
          try { history.pushState(mergeVendorHistoryState(_prevViewName || 'home'), '', window.location.href); } catch(_) {}
        }
      }
      return;
    }

    // Public/auth screen transitions remain owned by qs-init.js.
    if (document.body.classList.contains('qs-show-auth')) return;

    // Defensive fallback for an app shell without an authenticated session.
    const onHome = !_prevViewName || _prevViewName === 'home';
    if (onHome) {
      if (_backPressedOnce) {
        clearTimeout(_backPressTimer);
        return;
      }
      _backPressedOnce = true;
      toast('Press back again to exit', 'info', 2000);
      try { history.pushState(mergeVendorHistoryState('home'), '', window.location.href); } catch(_) {}
      _backPressTimer = setTimeout(function () { _backPressedOnce = false; }, 2000);
    } else {
      setActiveView('home', false, true);
      try { history.pushState(mergeVendorHistoryState('home'), '', window.location.href); } catch(_) {}
    }
  });

  initAuth();

  window.addEventListener('unhandledrejection', function (ev) {
    errlog('Unhandled rejection:', ev.reason);
    // errlog() already forwards to Sentry if available — no double capture needed.
    // Only show toast for unexpected errors, not deliberate AbortController aborts.
    const reason = ev.reason;
    const isAbort = reason && (reason.name === 'AbortError' || String(reason).includes('abort'));
    if (!isAbort) toast('An unexpected error occurred. See console.', 'error');
  });





  // ═══════════════════════════════════════════════════════════════════════════
  // §18  INVENTORY BRIDGE — window.__QS_APP public API for inventory.js
  // ═══════════════════════════════════════════════════════════════════════════
  // ── INVENTORY BRIDGE — exposes everything inventory.js needs ─────────────
  // inventory.js reads window.__QS_APP; appss.js delegates back via __QS_INVENTORY
  let _editingProductId = editingProductId; // mirror - kept in sync

  window.__QS_APP = {
    getClient,
    getUser: () => currentUser,
    showLoginForm,
    get currentUser() { return currentUser; },
    saveState,
    // Returns a frozen shallow copy — callers can read but cannot mutate arrays
    // or replace top-level properties. Use the explicit mutation methods below.
    getState: () => Object.freeze({
      products:   Object.freeze(state.products.map(p => Object.freeze(Object.assign({}, p)))),
      sales:      Object.freeze(state.sales.map(s => Object.freeze(Object.assign({}, s)))),
      notes:      Object.freeze(state.notes.map(n => Object.freeze(Object.assign({}, n)))),
      categories: Object.freeze(state.categories.slice()),
      logs:       Object.freeze(state.logs.map(l => Object.freeze(Object.assign({}, l)))),
      changes:    Object.freeze(state.changes.slice()),
    }),

    // ── State mutation methods ──────────────────────────────────────────────
    // inventory.js must use these instead of mutating the getState() result.
    // They operate on the live closure variable so saves and renders see changes.

    addProduct: function(product) {
      state.products.push(product);
    },
    newRequestId: noteUid,
    updateNote: function(id, patch) {
      const note = state.notes.find(n => String(n.id) === String(id));
      if (!note) return false;
      Object.assign(note, patch);
      renderNotes();
      return true;
    },
    restoreNote: function(note) {
      if (!note || !note.id) return false;
      const existing = state.notes.find(n => String(n.id) === String(note.id));
      if (existing) Object.assign(existing, note);
      else state.notes.push(Object.assign({}, note));
      renderNotes();
      return true;
    },

    // Patch an existing product in place by id.
    // patch is a plain object — only keys present in patch are updated.
    updateProduct: function(id, patch) {
      const p = state.products.find(x => x.id === id);
      if (!p) return false;
      Object.assign(p, patch);
      return true;
    },

    // Remove a product and all its local sales/changes by id.
    // Returns { productCopy, orphanedSaleIds } for caller to use in queue.
    deleteProduct: function(id) {
      const p = state.products.find(x => x.id === id);
      if (!p) return null;
      const productCopy    = Object.assign({}, p);
      const orphanedSaleIds = state.sales.filter(s => s.productId === id).map(s => s.id);
      state.products = state.products.filter(x => x.id !== id);
      state.sales    = state.sales.filter(x => x.productId !== id);
      state.changes  = (state.changes || []).filter(x => x.productId !== id);
      return { productCopy, orphanedSaleIds };
    },

    // Add a product and its category from a CSV import row.
    importProduct: function(product, categoryName) {
      state.products.push(product);
      if (categoryName && !state.categories.includes(categoryName)) {
        state.categories.push(categoryName);
      }
    },

    // Add a category only (for manual category creation in settings).
    addCategory: function(name) {
      if (!state.categories.includes(name)) state.categories.push(name);
    },
    // ── End mutation methods ────────────────────────────────────────────────
    syncCloudData,
    showConfirm,
    generateAdvancedInsights,
    toast,
    errlog,
    uid,
    showLoading,
    addActivityLog,
    compressImage,
    createModalBackdrop,
    createModalCloseButton,
    renderProducts,
    renderDashboard,
    renderChips,
    openModalFor,
    getEditingProductId:  () => editingProductId,
    setEditingProductId:  (v) => { editingProductId = v; },
  };
  Object.freeze(window.__QS_APP);

  // Call inventory.js initAll once it has loaded
  if (window.__QS_INVENTORY) {
    window.__QS_INVENTORY.initAll();
  } else {
    // inventory.js loads with defer — wait for it
    document.addEventListener('qs:inventory:ready', function () {
      window.__QS_INVENTORY.initAll();
    });
  }

  log('QuickShop loaded successfully');
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initApp);
} else {
  initApp();
}

