/* ═══════════════════════════════════════════════════════════════════════════
   catalog.js — QuickShop Public Catalog  (STANDALONE)

   Loaded for legacy ?store= / ?token= links and clean one-segment public store paths.
   Zero dependency on appss.js, inventory.js, or share-catalog.js.
   Requires only: supabase-config.js  (sets window.__QS_SUPABASE synchronously)

   Features
   ─────────
   · Multi-product cart with qty management (Jumia / Amazon style)
   · WhatsApp multi-item checkout — one consolidated order message
   · Dual-image product cards, tap-to-cycle, long-tap to lightbox
   · Category filter chips + live client-side search
   · Skeleton loading → data → empty/error states
   · XSS-safe: all dynamic content via textContent / property assignment
   · Memory-efficient: single event delegation on grid & cart, not per-card
   · Accessible: ARIA roles, labels, focus management, keyboard nav
   · Handles both URL patterns:
       /<public-slug>          — clean permanent public store identity
       ?store=<UUID-or-slug>   — legacy direct links
       ?token=<opaque-token>   — legacy, resolved via share_links table
   ═══════════════════════════════════════════════════════════════════════════ */

(function () {
  'use strict';

  /* ── 0. EARLY GUARD ───────────────────────────────────────────────────── */

  var _p = new URLSearchParams(window.location.search);
  var _cleanPublicSlug = window.__QS_PUBLIC_STORE_SLUG ||
    (window.QSPublicStoreRoute && typeof window.QSPublicStoreRoute.parsePath === 'function'
      ? window.QSPublicStoreRoute.parsePath(window.location.pathname)
      : null);
  // A clean path is the canonical identity and cannot be overridden by legacy
  // query parameters appended to it. Query-based store/token routes remain
  // unchanged when the pathname is not a clean public store path.
  var IS_PUBLIC_SLUG = !!_cleanPublicSlug;
  var STORE_ID = (IS_PUBLIC_SLUG ? _cleanPublicSlug : (_p.get('store') || ''))
    .replace(/[^a-zA-Z0-9\-]/g, '').slice(0, 64);
  var TOKEN = (IS_PUBLIC_SLUG ? '' : (_p.get('token') || ''))
    .replace(/[^a-zA-Z0-9\-_]/g, '').slice(0, 128);
  // Phone query parameters are legacy input only and are never trusted as a
  // WhatsApp recipient. The vendor's saved number is resolved by get_vendor_phone.
  var SELLER_PHONE = '';

  // Marketplace-origin context is deliberately constrained. We accept only a
  // boolean origin marker and a sanitized canonical slug, never an arbitrary
  // return URL.
  var MARKET_ORIGIN = _p.get('from') === 'market';
  var MARKET_PRODUCT = (_p.get('market_product') || '')
    .replace(/[^a-zA-Z0-9_-]/g, '')
    .slice(0, 200);
  var MARKET_RETURN_URL = MARKET_ORIGIN
    ? '/search.html' + (MARKET_PRODUCT ? '?product=' + encodeURIComponent(MARKET_PRODUCT) : '')
    : '';

  // A marketplace handoff pid is a one-time instruction: open the selected
  // product on the first visit, but do not replay it after a storefront refresh.
  // Keep store/from/market_product so the vendor context and marketplace return
  // destination remain intact. Direct vendor ?pid= links remain persistent.
  var MARKET_HANDOFF_PID = (_p.get('pid') || '')
    .replace(/[^a-zA-Z0-9\-]/g, '')
    .slice(0, 64);
  if (MARKET_ORIGIN && MARKET_HANDOFF_PID) {
    try {
      var _cleanStoreUrl = new URL(window.location.href);
      _cleanStoreUrl.searchParams.delete('pid');
      window.history.replaceState(
        window.history.state,
        '',
        _cleanStoreUrl.pathname + _cleanStoreUrl.search + _cleanStoreUrl.hash
      );
    } catch (_) {}
  }

  // Validate STORE_ID — must be 3-64 alphanumeric/hyphen chars.
  // Rejects obviously garbage params without hitting the DB.
  var _validStoreId = /^[a-zA-Z0-9\-]{1,64}$/.test(STORE_ID);

  var IS_PROD = (
    window.location.hostname !== 'localhost' &&
    !window.location.hostname.startsWith('127.') &&
    !window.location.hostname.startsWith('192.168.')
  );

  if (!STORE_ID && !TOKEN) return; // not a catalog URL — do nothing
  var CATALOG_IDENTITY_COLUMN = IS_PUBLIC_SLUG ? 'public_slug' : 'slug';

  /* ── 0b. REFERRAL CAPTURE ──────────────────────────────────────────────── */
  // Keep referral intent through catalog navigation, refreshes and PWA restarts.
  // Only a well-formed UUID or short code replaces a previously pending click.
  (function () {
    try {
      var _refRaw = _p.get('ref') || '';
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(_refRaw) ||
          /^[0-9a-f]{16}$/i.test(_refRaw)) {
        localStorage.setItem('qs_pending_referral', _refRaw);
        sessionStorage.setItem('qs_referrer_id', _refRaw);
      }
    } catch (_) {}
  })();

  /* ── 1. WAIT FOR SUPABASE ──────────────────────────────────────────────── */

  function waitForClient(timeoutMs) {
    return new Promise(function (resolve) {
      if (window.__QS_SUPABASE && window.__QS_SUPABASE.client)
        return resolve(window.__QS_SUPABASE.client);
      var waited = 0;
      // Poll every 100ms for the first 3 seconds (CDN usually loads by then),
      // then every 500ms up to timeoutMs — reduces CPU on very slow connections.
      var iv = setInterval(function () {
        if (window.__QS_SUPABASE && window.__QS_SUPABASE.client) {
          clearInterval(iv);
          return resolve(window.__QS_SUPABASE.client);
        }
        waited += 100;
        if (waited >= (timeoutMs || 20000)) {
          clearInterval(iv);
          return resolve(null);
        }
        // After 3s, slow the polling — the library is taking a long time to load
        if (waited === 3000) {
          clearInterval(iv);
          iv = setInterval(function () {
            if (window.__QS_SUPABASE && window.__QS_SUPABASE.client) {
              clearInterval(iv); return resolve(window.__QS_SUPABASE.client);
            }
            waited += 500;
            if (waited >= (timeoutMs || 20000)) {
              clearInterval(iv); return resolve(null);
            }
          }, 500);
        }
      }, 100);
    });
  }

  // Navigation token — prevents stale async results writing to DOM after
  // the user has navigated away. Every async function increments _navSeq
  // at entry and checks it before any DOM write after an await.
  var _navSeq  = 0;
  var _scrollY = 0;  // saved before detail open, restored on back

  // Shared scroll lock for nested overlays (detail -> lightbox, cart -> detail).
  // The storefront stays fixed until the final overlay closes.
  var _overlayLockDepth = 0;
  var _overlayScrollY = 0;
  var _bodyLockSnapshot = null;

  function lockCatalogScroll() {
    _overlayLockDepth += 1;
    if (_overlayLockDepth !== 1) return;

    _overlayScrollY = window.scrollY || window.pageYOffset || 0;
    _bodyLockSnapshot = {
      position: document.body.style.position,
      top: document.body.style.top,
      left: document.body.style.left,
      right: document.body.style.right,
      width: document.body.style.width,
      overflow: document.body.style.overflow
    };

    document.body.style.position = 'fixed';
    document.body.style.top = '-' + _overlayScrollY + 'px';
    document.body.style.left = '0';
    document.body.style.right = '0';
    document.body.style.width = '100%';
    document.body.style.overflow = 'hidden';
  }

  function unlockCatalogScroll() {
    if (_overlayLockDepth <= 0) {
      _overlayLockDepth = 0;
      return;
    }

    _overlayLockDepth -= 1;
    if (_overlayLockDepth !== 0) return;

    var snap = _bodyLockSnapshot || {};
    document.body.style.position = snap.position || '';
    document.body.style.top = snap.top || '';
    document.body.style.left = snap.left || '';
    document.body.style.right = snap.right || '';
    document.body.style.width = snap.width || '';
    document.body.style.overflow = snap.overflow || '';
    _bodyLockSnapshot = null;

    // Let the browser finish removing the fixed-body lock before restoring
    // the exact browsing position. This avoids a competing native restoration
    // frame that can jump the customer back toward the top of the product list.
    var restoreY = _overlayScrollY;
    window.requestAnimationFrame(function () {
      // The site may opt into smooth scrolling for deliberate navigation.
      // Scroll restoration is not navigation: it must be immediate, otherwise
      // the browser visibly animates from the top back to the saved card.
      var root = document.documentElement;
      var previousScrollBehavior = root.style.scrollBehavior;
      root.style.scrollBehavior = 'auto';
      window.scrollTo(0, restoreY);
      root.style.scrollBehavior = previousScrollBehavior;
    });
  }

  // Image transform — rewrites Supabase Storage URLs to use the render
  // endpoint, serving vendor photos at the right size for each context.
  // 4MB phone photos → 80-120KB at point of use.
  /* ── 2. CART STATE ────────────────────────────────────────────────────── */
  //  Map<productId: string, { product: Object, qty: number }>
  //  Persisted to sessionStorage so cart survives accidental refreshes.
  //  Restored after allProducts is loaded (needs product objects to re-hydrate).

  var cart = new Map();
  var LEGACY_CART_KEY = 'qs_cart_v1';
  var CART_KEY = LEGACY_CART_KEY;

  function scopeCartToStore(storeId) {
    CART_KEY = 'qs_cart_v2:' + String(storeId || '').slice(0, 80);
    try {
      if (!sessionStorage.getItem(CART_KEY)) {
        var legacy = sessionStorage.getItem(LEGACY_CART_KEY);
        if (legacy) sessionStorage.setItem(CART_KEY, legacy);
      }
    } catch (_) {}
  }

  function _saveCart() {
    try {
      var entries = [];
      cart.forEach(function (e, pid) {
        entries.push({ id: pid, qty: e.qty });
      });
      sessionStorage.setItem(CART_KEY, JSON.stringify(entries));
    } catch (_) { /* sessionStorage unavailable — silent */ }
  }

  function _restoreCart(products) {
    try {
      var raw = sessionStorage.getItem(CART_KEY);
      if (!raw) return;
      var entries = JSON.parse(raw);
      if (!Array.isArray(entries)) return;
      entries.forEach(function (e) {
        var product = products.find(function (p) { return p.id === e.id; });
        if (!product) return; // another store or removed product
        var maxStock = typeof product.qty === 'number' ? product.qty : Infinity;
        var qty = Math.min(Math.max(1, Math.floor(Number(e.qty) || 1)), maxStock);
        if (qty > 0) cart.set(e.id, { product: product, qty: qty });
      });

      _saveCart();
      if (CART_KEY !== LEGACY_CART_KEY) sessionStorage.removeItem(LEGACY_CART_KEY);
    } catch (_) { /* corrupt data — start fresh */ }
  }

  function cartAdd(product) {
    if (!cart.has(product.id)) {
      cart.set(product.id, { product: product, qty: 1 });
      _saveCart();
      refreshCartUI();
    }
  }

  function cartSetQty(productId, qty) {
    var entry = cart.get(productId);
    if (!entry) return;
    var maxStock = (typeof entry.product.qty === 'number') ? entry.product.qty : Infinity;
    var n = Math.min(Math.max(0, Math.floor(Number(qty) || 0)), maxStock);
    if (n === 0) { cart.delete(productId); }
    else         { entry.qty = n; }
    _saveCart();
    refreshCartUI();
  }

  function cartRemove(productId) {
    cart.delete(productId);
    _saveCart();
    refreshCartUI();
  }

  function cartCount() {
    var n = 0;
    cart.forEach(function (e) { n += e.qty; });
    return n;
  }

  function cartTotal() {
    var t = 0;
    cart.forEach(function (e) { t += e.product.price * e.qty; });
    return t;
  }

  /* ── 3. FORMATTING ────────────────────────────────────────────────────── */

  function fmt(v) {
    return '\u20A6' + Number(v || 0).toLocaleString('en-NG', {
      minimumFractionDigits: 0, maximumFractionDigits: 0
    });
  }

  function mono(name) {
    return (name || '?').trim().split(/\s+/).map(function (w) { return w[0] || ''; })
      .slice(0, 2).join('').toUpperCase() || '?';
  }

  // Validates image URL — rejects javascript: URIs on older browsers.
  function safeImgSrc(url) {
    if (typeof url !== 'string') return '';
    if (url.startsWith('data:image/')) return url;
    if (!url.startsWith('https://')) return '';
    return url;
  }

  /* ── 4. CSS INJECTION — scoped under #qs-catalog, injected once ────────── */

  function injectCSS() {
    if (document.getElementById('qs-cat-css')) return;
    var s = document.createElement('style');
    s.id = 'qs-cat-css';
    s.textContent = [
      /* --- body catalog mode --- */
      'body.qs-cat{background:#0b0b10;color:#f0f0f6;',
        'font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;',
        '-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale;',
        'min-height:100vh;overflow-x:hidden;}',
      'body.qs-cat #qs-landing,body.qs-cat .app,body.qs-cat .bottom-nav,',
        'body.qs-cat #loginScreen{display:none!important;}',

      /* --- root catalog wrapper --- */
      '#qs-catalog{display:none;padding-bottom:140px;}',
      'body.qs-cat #qs-catalog{display:block;}',

      /* ── STORE HERO — scrolls naturally, not sticky ─────────────────────────
       * height:auto — sizes to content so tagline never clips or overflows.
       * min-height ensures the hero has presence even with no tagline. ── */

      '#cat-hero{position:relative;overflow:hidden;min-height:160px;}',

      /* Blurred banner — fills hero */
      '#cat-hdr-banner{',
        'position:absolute;inset:-14px;z-index:0;',
        'background-size:cover;background-position:center;',
        'filter:blur(26px) brightness(0.28) saturate(1.4);',
        'transform:scale(1.15);}',
      '#cat-hdr-banner.no-image{',
        'background:linear-gradient(160deg,#12101a 0%,#0d0b14 100%);',
        'filter:none;transform:none;}',

      /* Scrim */
      '#cat-hdr-scrim{position:absolute;inset:0;z-index:1;',
        'background:linear-gradient(180deg,rgba(0,0,0,0.08) 0%,rgba(0,0,0,0.58) 100%);}',

      /* Expanded content — in flow, not absolute, so it sets the hero height */
      '#cat-hdr-expanded{',
        'position:relative;z-index:2;',
        'display:flex;flex-direction:column;align-items:center;justify-content:center;',
        'padding:22px 18px 20px;gap:9px;}',

      /* Large avatar */
      '#cat-avatar{width:54px;height:54px;border-radius:15px;flex-shrink:0;',
        'background:rgba(255,255,255,0.08);',
        'border:1.5px solid rgba(255,255,255,0.22);',
        'box-shadow:0 4px 18px rgba(0,0,0,0.5);',
        'display:flex;align-items:center;justify-content:center;',
        'font-size:19px;font-weight:900;color:#fff;overflow:hidden;}',
      '#cat-avatar img{width:100%;height:100%;object-fit:cover;border-radius:13px;}',

      /* Store name — vendor identity is the hero, not platform branding. */
      '#cat-store-name{font-size:clamp(23px,5.8vw,30px);font-weight:850;color:#fff;',
        'letter-spacing:-.7px;line-height:1.08;text-align:center;',
        'text-shadow:0 2px 14px rgba(0,0,0,0.48);',
        'width:100%;max-width:720px;min-width:0;overflow:hidden;',
        'overflow-wrap:anywhere;text-wrap:balance;',
        'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;}',

      /* Meta row */
      '#cat-hdr-meta{display:flex;align-items:center;justify-content:center;',
        'flex-wrap:wrap;gap:5px;width:100%;}',
      '#cat-store-sub{font-size:10.5px;color:rgba(255,255,255,0.5);font-weight:500;}',

      /* Status pill in hero */
      '#cat-status{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;',
        'background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.3);',
        'border-radius:100px;padding:2px 8px 2px 6px;}',
      '#cat-status-text{font-size:9.5px;font-weight:700;color:#34d399;letter-spacing:.4px;}',
      '.cat-live-dot{width:5px;height:5px;border-radius:50%;background:#34d399;flex-shrink:0;',
        'animation:cat-pulse 2s ease-in-out infinite;}',
      '@keyframes cat-pulse{0%,100%{opacity:1}50%{opacity:.25}}',

      /* location + delivery */
      '#cat-store-location{display:none;}',
      '#cat-store-location.cat-store-location-line{display:contents;}',
      '.cat-loc-text{font-size:10.5px;color:rgba(255,255,255,0.5);font-weight:500;}',
      '.cat-delivery-badge{display:inline-flex;align-items:center;gap:3px;',
        'font-size:9.5px;font-weight:700;letter-spacing:.2px;',
        'padding:2px 7px;border-radius:100px;white-space:nowrap;}',
      '.cat-delivery-yes{background:rgba(16,185,129,0.15);',
        'border:1px solid rgba(16,185,129,0.3);color:#34d399;}',
      '.cat-delivery-no{background:rgba(255,255,255,0.07);',
        'border:1px solid rgba(255,255,255,0.12);color:rgba(255,255,255,0.45);}',

      /* Tagline — secondary store detail, after the name and status. */
      '#cat-tagline{display:none;width:100%;max-width:640px;min-width:0;',
        'margin:2px 0 0;padding:5px 12px;box-sizing:border-box;',
        'font-size:11px;font-style:italic;font-weight:400;text-align:center;',
        'color:rgba(255,255,255,0.56);line-height:1.5;',
        'background:rgba(0,0,0,0.18);',
        'border:1px solid rgba(255,255,255,0.08);border-radius:8px;',
        'white-space:normal;overflow-wrap:anywhere;word-break:normal;}',
      '#cat-tagline.visible{display:block;}',

      /* ── STICKY COMPACT BAR ──────────────────────────────────────────────
       * height:0 in flow — contributes no space between hero and search.
       * The 56px bar is absolutely positioned inside this zero-height anchor.
       * position:sticky;top:0 still works — the anchor sticks, content hangs. ── */
      '#cat-hdr{position:sticky;top:0;z-index:100;',
        'height:0;overflow:visible;}',

      /* Compact bar — positioned relative to sticky anchor, not in flow */
      '#cat-hdr-compact{',
        'position:absolute;top:0;left:0;right:0;',
        'height:56px;display:flex;align-items:center;',
        'padding:0 16px;gap:10px;',
        'opacity:0;pointer-events:none;',
        'transition:opacity .22s ease;}',

      /* Small avatar */
      '#cat-avatar-sm{width:34px;height:34px;border-radius:10px;flex-shrink:0;',
        'background:rgba(255,255,255,0.08);',
        'border:1.5px solid rgba(255,255,255,0.18);',
        'display:flex;align-items:center;justify-content:center;',
        'font-size:12px;font-weight:900;color:#fff;overflow:hidden;}',
      '#cat-avatar-sm img{width:100%;height:100%;object-fit:cover;border-radius:8px;}',

      /* Name in compact */
      '#cat-name-sm{flex:1;font-size:15px;font-weight:700;color:#fff;',
        'letter-spacing:-.3px;',
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;',
        'text-shadow:0 1px 4px rgba(0,0,0,0.5);}',

      /* Compact status pill */
      '.cat-status-pill{display:inline-flex;align-items:center;gap:4px;flex-shrink:0;',
        'background:rgba(16,185,129,0.15);border:1px solid rgba(16,185,129,0.3);',
        'border-radius:100px;padding:2px 8px 2px 6px;',
        'font-size:9.5px;font-weight:700;color:#34d399;letter-spacing:.4px;}',

      /* ── SCROLLED STATE — compact bar fades in as one unit ── */
      '#cat-hdr.scrolled #cat-hdr-compact{',
        'opacity:1;pointer-events:auto;',
        'background:rgba(11,11,16,0.97);',
        'border-bottom:1px solid rgba(255,255,255,0.08);}',

      /* --- search --- */
      '#cat-search-wrap{box-sizing:border-box;width:100%;max-width:1180px;margin:0 auto;padding:14px 14px 5px;background:#0b0b10;}',
      '#cat-search{width:100%;padding:11px 14px;',
        'background:rgba(255,255,255,0.055);',
        'border:1px solid rgba(255,255,255,0.08);',
        'border-radius:13px;color:#f0f0f6;font-size:14px;',
        'outline:none;box-sizing:border-box;',
        'transition:border-color .18s,background .18s;',
        '-webkit-appearance:none;}',
      '#cat-search::placeholder{color:rgba(240,240,246,0.28);}',
      '#cat-search:focus{border-color:rgba(124,58,237,0.5);',
        'background:rgba(124,58,237,0.06);}',

      /* --- marketplace-origin cart summary --- */
      '#cat-market-cart{position:sticky;top:56px;z-index:110;display:flex;',
        'align-items:center;justify-content:space-between;gap:10px;',
        'padding:10px 12px;background:rgba(21,21,29,0.98);',
        'border-bottom:1px solid rgba(255,255,255,0.08);',
        'box-shadow:0 5px 18px rgba(0,0,0,0.16);}',
      '#cat-market-cart-copy{min-width:0;display:flex;flex-direction:column;gap:3px;}',
      '#cat-market-cart-label{font-size:12px;font-weight:800;color:#f0f0f6;}',
      '#cat-market-cart-summary{font-size:11px;color:rgba(240,240,246,0.58);}',
      '#cat-market-cart-btn{flex-shrink:0;border:0;border-radius:10px;',
        'padding:10px 12px;background:#25d366;color:#062b16;',
        'font-size:12px;font-weight:850;cursor:pointer;white-space:nowrap;}',
      '#cat-market-cart-btn:disabled{opacity:.45;cursor:not-allowed;}',
      '@media(max-width:360px){#cat-market-cart{align-items:flex-start;}#cat-market-cart-btn{padding:9px 8px;font-size:11px;}}',

      /* --- category chips --- */
      '#cat-chips{box-sizing:border-box;width:100%;max-width:1180px;margin:0 auto;display:flex;gap:7px;padding:9px 14px 12px;overflow-x:auto;',
        'scrollbar-width:none;-webkit-overflow-scrolling:touch;}',
      '#cat-chips::-webkit-scrollbar{display:none;}',
      '.cat-chip{flex-shrink:0;padding:6px 15px;border-radius:100px;',
        'font-size:12px;font-weight:600;cursor:pointer;border:1px solid transparent;',
        'background:rgba(255,255,255,0.055);color:rgba(240,240,246,0.55);',
        'transition:all .16s ease;-webkit-tap-highlight-color:transparent;}',
      '.cat-chip:active{opacity:.75;}',
      '.cat-chip.active{background:rgba(124,58,237,0.18);color:#b79fff;',
        'border-color:rgba(124,58,237,0.35);font-weight:700;}',

      /* --- results bar --- */
      '#cat-results-bar{box-sizing:border-box;width:100%;max-width:1180px;margin:0 auto;padding:4px 16px 10px;',
        'font-size:10.5px;color:rgba(240,240,246,0.48);font-weight:700;',
        'letter-spacing:.5px;text-transform:uppercase;}',

      /* --- grid: comfortable two-column shopping on phones, more choice on wide screens --- */
      '#cat-grid{box-sizing:border-box;width:100%;max-width:1180px;margin:0 auto;display:grid;',
        'grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:0 14px;}',
      '@media(min-width:620px){#cat-grid{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;padding:0 20px;}}',
      '@media(min-width:980px){#cat-grid{grid-template-columns:repeat(4,minmax(0,1fr));}}',

      /* --- card: quieter surfaces let product photography and prices lead --- */
      '.cat-card{min-width:0;background:linear-gradient(160deg,rgba(255,255,255,0.055),rgba(255,255,255,0.025));',
        'border:1px solid rgba(255,255,255,0.09);',
        'border-radius:17px;overflow:hidden;',
        'display:flex;flex-direction:column;',
        'box-shadow:0 3px 14px rgba(0,0,0,0.12);',
        'transition:transform .18s ease,border-color .18s ease,box-shadow .18s ease;}',
      '@media(hover:hover){.cat-card:hover{',
        'transform:translateY(-3px);',
        'border-color:rgba(167,139,250,0.34);',
        'box-shadow:0 12px 28px rgba(0,0,0,0.28);}}',
      '.cat-card.oos{opacity:.72;}',

      /* --- thumb --- */
      '.cat-thumb{aspect-ratio:1/1;position:relative;overflow:hidden;',
        'background:rgba(255,255,255,0.04);flex-shrink:0;}',
      '.cat-thumb img{width:100%;height:100%;object-fit:cover;',
        'display:block;transition:opacity .2s,transform .3s ease;}',
      '@media(hover:hover){.cat-card:hover .cat-thumb img{transform:scale(1.03);}}',
      '.cat-thumb .cat-mono,.cat-thumb .cat-emoji{',
        'position:absolute;inset:0;display:flex;align-items:center;justify-content:center;}',
      '.cat-mono{font-size:24px;font-weight:900;color:rgba(255,255,255,0.18);}',
      '.cat-emoji{font-size:34px;}',
      '.cat-img-dots{position:absolute;bottom:6px;left:0;right:0;',
        'display:flex;justify-content:center;gap:4px;pointer-events:none;}',
      '.cat-img-dot{width:5px;height:5px;border-radius:50%;',
        'transition:background .2s;display:inline-block;}',
      '.cat-img-dot.on{background:#fff;}',
      '.cat-img-dot.off{background:rgba(255,255,255,0.3);}',

      /* --- stock badges --- */
      '.cat-badge{position:absolute;top:8px;right:8px;',
        'font-size:8.5px;font-weight:800;letter-spacing:.5px;',
        'padding:3px 7px;border-radius:100px;text-transform:uppercase;}',
      '.cat-badge-oos{background:rgba(220,38,38,0.9);color:#fff;}',
      '.cat-badge-low{background:rgba(217,119,6,0.92);color:#fff;}',

      /* --- stock count --- */
      '.cat-stock{font-size:10px;font-weight:600;color:#10b981;margin-top:3px;',
        'letter-spacing:.1px;}',

      /* --- card info --- */
      '.cat-info{padding:11px 12px 6px;flex:1;min-width:0;}',
      '.cat-cat{display:inline-block;max-width:100%;font-size:9px;font-weight:750;letter-spacing:.55px;',
        'text-transform:uppercase;color:rgba(196,181,253,0.82);margin-bottom:6px;',
        'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;}',
      '.cat-name{font-size:13.5px;font-weight:720;color:#f7f6fb;',
        'line-height:1.38;margin-bottom:7px;',
        'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;}',
      '.cat-price{font-size:16px;font-weight:850;color:#d1c4ff;letter-spacing:-.35px;',
        'display:block;}',

      /* --- add to cart button --- */
      '.cat-add-btn{display:flex;align-items:center;justify-content:center;gap:5px;',
        'margin:7px 10px 10px;padding:10px 0;border-radius:11px;',
        'font-size:12px;font-weight:850;cursor:pointer;border:1px solid rgba(167,139,250,0.16);',
        'background:linear-gradient(135deg,rgba(124,58,237,0.2),rgba(109,40,217,0.12));color:#c4b5fd;',
        'transition:all .15s;-webkit-tap-highlight-color:transparent;}',
      '.cat-add-btn.in-cart{background:rgba(16,185,129,0.15);color:#34d399;}',
      '.cat-add-btn.in-cart .cat-btn-icon::before{content:"✓";}',
      '.cat-add-btn:not(.in-cart) .cat-btn-icon::before{content:"+";}',
      '.cat-add-btn[disabled]{opacity:.4;cursor:not-allowed;}',

      /* --- empty / error states --- */
      '#cat-empty,#cat-error{padding:60px 20px;text-align:center;',
        'display:none;flex-direction:column;align-items:center;gap:12px;}',
      '#cat-empty.show,#cat-error.show{display:flex;}',
      '.cat-state-icon{font-size:48px;margin-bottom:4px;}',
      '.cat-state-title{font-size:17px;font-weight:800;color:#fff;}',
      '.cat-state-sub{font-size:13px;color:rgba(240,240,246,0.4);line-height:1.6;max-width:260px;}',

      /* --- skeleton --- */
      '#cat-skeletons{box-sizing:border-box;width:100%;max-width:1180px;margin:0 auto;display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px;padding:0 14px;}',
      '@media(min-width:620px){#cat-skeletons{grid-template-columns:repeat(3,minmax(0,1fr));gap:16px;padding:0 20px;}}',
      '@media(min-width:980px){#cat-skeletons{grid-template-columns:repeat(4,minmax(0,1fr));}}',
      '.cat-skel{background:rgba(255,255,255,0.04);border-radius:14px;overflow:hidden;}',
      '.cat-skel-thumb{aspect-ratio:1/1;background:rgba(255,255,255,0.06);',
        'animation:cat-skel 1.4s ease-in-out infinite alternate;}',
      '.cat-skel-lines{padding:10px;}',
      '.cat-skel-line{height:9px;border-radius:5px;margin-bottom:8px;',
        'background:rgba(255,255,255,0.06);',
        'animation:cat-skel 1.4s ease-in-out infinite alternate;}',
      '.cat-skel-line.short{width:55%;}',
      '.cat-skel-btn{height:34px;border-radius:10px;margin:4px 10px 10px;',
        'background:rgba(255,255,255,0.04);',
        'animation:cat-skel 1.4s ease-in-out infinite alternate;}',
      '@keyframes cat-skel{from{opacity:.4}to{opacity:.9}}',

      /* --- cart bar (sticky bottom) --- */
      '#cat-cart-bar{position:fixed;bottom:0;left:0;right:0;z-index:200;',
        'padding:10px 14px 14px;',
        'background:rgba(14,14,20,0.95);backdrop-filter:blur(20px);',
        '-webkit-backdrop-filter:blur(20px);',
        'border-top:1px solid rgba(255,255,255,0.1);',
        'transform:translateY(100%);transition:transform .25s cubic-bezier(.16,1,.3,1);',
        'padding-bottom:max(14px,env(safe-area-inset-bottom));}',
      '#cat-cart-bar.visible{transform:translateY(0);}',
      '#cat-cart-bar-inner{',
        'display:flex;align-items:center;justify-content:space-between;',
        'background:linear-gradient(135deg,#7c3aed,#6d28d9);',
        'border-radius:14px;padding:13px 16px;cursor:pointer;',
        'box-shadow:0 8px 30px rgba(124,58,237,0.4);',
        '-webkit-tap-highlight-color:transparent;}',
      '#cat-cart-left{display:flex;align-items:center;gap:10px;}',
      '#cat-cart-badge{background:rgba(255,255,255,0.25);color:#fff;',
        'font-size:11px;font-weight:800;width:22px;height:22px;border-radius:50%;',
        'display:flex;align-items:center;justify-content:center;}',
      '#cat-cart-label{color:#fff;font-size:14px;font-weight:700;}',
      '#cat-cart-total-preview{color:rgba(255,255,255,0.85);font-size:14px;font-weight:700;}',

      /* --- cart drawer overlay --- */
      '#cat-cart-overlay{position:fixed;inset:0;z-index:300;',
        'background:rgba(0,0,0,0);',
        'pointer-events:none;transition:background .25s;}',
      '#cat-cart-overlay.open{background:rgba(0,0,0,0.72);pointer-events:auto;}',
      '#cat-cart-drawer{position:absolute;bottom:0;left:0;right:0;',
        'background:#18181f;',
        'border-top-left-radius:22px;border-top-right-radius:22px;',
        'border-top:1px solid rgba(255,255,255,0.1);',
        'max-height:85vh;display:flex;flex-direction:column;',
        'transform:translateY(100%);',
        'transition:transform .3s cubic-bezier(.16,1,.3,1);}',
      '#cat-cart-overlay.open #cat-cart-drawer{transform:translateY(0);}',
      '#cat-cart-dh{padding:16px 18px 12px;',
        'display:flex;align-items:center;justify-content:space-between;',
        'border-bottom:1px solid rgba(255,255,255,0.08);flex-shrink:0;}',
      '#cat-cart-title{font-size:17px;font-weight:800;color:#fff;}',
      '#cat-cart-close{background:rgba(255,255,255,0.08);border:none;',
        'color:rgba(240,240,246,0.7);font-size:16px;cursor:pointer;',
        'width:32px;height:32px;border-radius:50%;',
        'display:flex;align-items:center;justify-content:center;}',
      '#cat-cart-items{overflow-y:auto;flex:1;padding:6px 0;}',
      '#cat-cart-empty-msg{padding:40px 20px;text-align:center;',
        'color:rgba(240,240,246,0.35);font-size:14px;}',

      /* --- cart item row --- */
      '.cart-item{display:flex;align-items:center;gap:10px;',
        'padding:10px 16px;border-bottom:1px solid rgba(255,255,255,0.05);}',
      '.cart-item:last-child{border-bottom:none;}',
      '.ci-thumb{width:44px;height:44px;border-radius:9px;',
        'background:rgba(255,255,255,0.06);flex-shrink:0;overflow:hidden;',
        'display:flex;align-items:center;justify-content:center;}',
      '.ci-thumb img{width:100%;height:100%;object-fit:cover;}',
      '.ci-thumb-mono{font-size:14px;font-weight:900;color:rgba(255,255,255,0.3);}',
      '.ci-info{flex:1;min-width:0;}',
      '.ci-name{font-size:13px;font-weight:700;color:#f0f0f6;',
        'white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}',
      '.ci-price{font-size:12px;color:rgba(240,240,246,0.5);margin-top:2px;}',
      '.ci-controls{display:flex;align-items:center;gap:6px;flex-shrink:0;}',
      '.qty-btn{width:28px;height:28px;border-radius:8px;border:none;cursor:pointer;',
        'background:rgba(255,255,255,0.08);color:#fff;',
        'font-size:16px;font-weight:700;',
        'display:flex;align-items:center;justify-content:center;',
        '-webkit-tap-highlight-color:transparent;}',
      '.qty-btn:active{background:rgba(255,255,255,0.15);}',
      '.qty-btn[disabled]{opacity:0.28;cursor:not-allowed;pointer-events:none;}',
      '.ci-stock-max{font-size:10px;color:#f87171;font-weight:600;margin-top:3px;}',
      '.ci-details{display:inline-flex;margin-top:5px;padding:0;border:none;background:none;',
        'color:#a78bfa;font-size:10.5px;font-weight:800;cursor:pointer;',
        'text-decoration:underline;text-underline-offset:2px;-webkit-tap-highlight-color:transparent;}',
      '.ci-details:active{opacity:.7;}',
      '.qty-val{font-size:14px;font-weight:700;color:#fff;min-width:20px;text-align:center;}',
      '.ci-remove{width:28px;height:28px;border-radius:8px;border:none;cursor:pointer;',
        'background:rgba(239,68,68,0.12);color:#f87171;',
        'font-size:14px;display:flex;align-items:center;justify-content:center;',
        '-webkit-tap-highlight-color:transparent;}',

      /* --- cart footer --- */
      '#cat-cart-footer{padding:14px 16px;border-top:1px solid rgba(255,255,255,0.08);',
        'flex-shrink:0;',
        'padding-bottom:max(16px,env(safe-area-inset-bottom));}',
      '#cat-total-row{display:flex;justify-content:space-between;align-items:center;',
        'margin-bottom:12px;}',
      '#cat-total-label{font-size:13px;color:rgba(240,240,246,0.5);font-weight:600;}',
      '#cat-total-amount{font-size:20px;font-weight:900;color:#fff;letter-spacing:-.5px;}',
      '#cat-checkout-btn{width:100%;padding:15px;border-radius:14px;border:none;',
        'background:#25d366;color:#fff;font-size:15px;font-weight:800;',
        'cursor:pointer;display:flex;align-items:center;justify-content:center;gap:8px;',
        'box-shadow:0 6px 24px rgba(37,211,102,0.35);',
        'transition:all .15s;letter-spacing:-.2px;',
        '-webkit-tap-highlight-color:transparent;}',
      '#cat-checkout-btn:active{transform:scale(.97);}',
      '#cat-checkout-btn:disabled{opacity:.5;cursor:not-allowed;}',
      '#cat-continue-shopping{width:100%;padding:12px;margin-bottom:9px;',
        'border:1px solid rgba(255,255,255,0.14);border-radius:12px;',
        'background:rgba(255,255,255,0.045);color:rgba(240,240,246,0.88);',
        'font-size:13px;font-weight:750;cursor:pointer;}',
      '#cat-continue-shopping:active{background:rgba(255,255,255,0.09);}',

      /* --- lightbox --- */
      '#cat-lightbox{position:fixed;inset:0;z-index:500;',
        'background:rgba(0,0,0,0.94);',
        'display:none;align-items:center;justify-content:center;',
        'flex-direction:column;gap:14px;padding:20px;}',
      '#cat-lightbox.open{display:flex;}',
      '#cat-lb-img{max-width:100%;max-height:80vh;',
        'border-radius:12px;object-fit:contain;}',
      '#cat-lb-close{position:absolute;top:16px;right:16px;',
        'background:rgba(255,255,255,0.12);border:none;color:#fff;',
        'width:38px;height:38px;border-radius:50%;font-size:18px;cursor:pointer;',
        'display:flex;align-items:center;justify-content:center;}',
      '#cat-lb-nav{display:none;align-items:center;gap:20px;}',
      '#cat-lightbox.multi #cat-lb-nav{display:flex;}',
      '.cat-lb-arr{background:rgba(255,255,255,0.12);border:none;color:#fff;',
        'width:44px;height:44px;border-radius:50%;font-size:24px;cursor:pointer;',
        'display:flex;align-items:center;justify-content:center;}',
      '.cat-lb-arr:disabled{opacity:0.25;pointer-events:none;}',
      '#cat-lb-counter{font-size:13px;font-weight:600;color:rgba(255,255,255,0.55);',
        'min-width:40px;text-align:center;}',

      /* --- footer branding CTA --- */
      '#cat-branding{padding:12px 20px 16px;text-align:center;}',
      '#cat-branding-link{display:inline-flex;flex-direction:column;align-items:center;',
        'gap:5px;text-decoration:none;',
        'background:rgba(255,255,255,0.04);border:1px solid rgba(255,255,255,0.08);',
        'border-radius:14px;padding:12px 20px;',
        'transition:all .2s;-webkit-tap-highlight-color:transparent;}',
      '#cat-branding-link:active{background:rgba(124,58,237,0.1);',
        'border-color:rgba(124,58,237,0.3);}',
      '#cat-branding-label{font-size:12px;color:rgba(240,240,246,0.35);font-weight:500;}',
      '#cat-branding-btn{font-size:13px;font-weight:800;',
        'color:rgba(167,139,250,0.8);letter-spacing:-.2px;}',

      /* --- soft gate (inactive vendor) --- */
      '#cat-soft-gate{display:none;flex-direction:column;align-items:center;',
        'padding:40px 24px 32px;text-align:center;gap:16px;}',
      '#cat-soft-gate.show{display:flex;}',
      '#cat-soft-gate-icon{font-size:48px;line-height:1;}',
      '#cat-soft-gate-title{font-size:18px;font-weight:900;color:#fff;letter-spacing:-.3px;}',
      '#cat-soft-gate-sub{font-size:14px;color:rgba(240,240,246,0.55);line-height:1.6;max-width:280px;}',
      '#cat-soft-gate-wa{display:inline-flex;align-items:center;gap:8px;',
        'background:#25d366;color:#fff;border:none;border-radius:14px;',
        'padding:14px 24px;font-size:15px;font-weight:800;cursor:pointer;',
        'text-decoration:none;margin-top:4px;letter-spacing:-.2px;',
        'box-shadow:0 6px 24px rgba(37,211,102,0.35);',
        '-webkit-tap-highlight-color:transparent;}',
      '#cat-soft-gate-wa:active{opacity:.85;}',
      /* Grid disabled overlay when soft-gated */
      '#cat-grid.qs-gated{pointer-events:none;opacity:0.18;filter:blur(2px);}',

      /* --- util --- */
      '.visually-hidden{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);}',

      /* --- image swipe strip --- */
      /* Outer clip — same aspect-ratio as the original thumb */
      '.cat-swipe-strip{position:relative;width:100%;aspect-ratio:1/1;overflow:hidden;',
        'background:rgba(255,255,255,0.04);flex-shrink:0;cursor:grab;}',
      '.cat-swipe-strip:active{cursor:grabbing;}',
      /* Inner track slides horizontally */
      '.cat-swipe-track{display:flex;height:100%;',
        'transition:transform .28s cubic-bezier(.4,0,.2,1);',
        'will-change:transform;}',
      '.cat-swipe-track.no-transition{transition:none;}',
      '.cat-swipe-slide{flex:0 0 100%;height:100%;position:relative;overflow:hidden;}',
      '.cat-swipe-slide img{width:100%;height:100%;object-fit:cover;display:block;',
        'pointer-events:none;-webkit-user-drag:none;user-select:none;}',
      /* Dots stay overlaid on the strip */
      '.cat-swipe-dots{position:absolute;bottom:7px;left:0;right:0;',
        'display:flex;justify-content:center;gap:4px;pointer-events:none;z-index:2;}',
      '.cat-swipe-dot{width:5px;height:5px;border-radius:50%;',
        'transition:background .2s,transform .2s;display:inline-block;}',
      '.cat-swipe-dot.on{background:#fff;transform:scale(1.25);}',
      '.cat-swipe-dot.off{background:rgba(255,255,255,0.35);}',
      /* Tap hint — fades in then out on first render of dual-image card */
      '.cat-swipe-hint{position:absolute;bottom:24px;left:0;right:0;',
        'display:flex;justify-content:center;pointer-events:none;z-index:3;}',
      '.cat-swipe-hint span{font-size:10px;font-weight:700;letter-spacing:.3px;',
        'color:rgba(255,255,255,0.7);background:rgba(0,0,0,0.55);',
        'border-radius:100px;padding:3px 9px;',
        'animation:cat-hint-fade 2.4s ease forwards;}',
      '@keyframes cat-hint-fade{0%{opacity:0}15%{opacity:1}70%{opacity:1}100%{opacity:0}}',

      /* --- description preview + see more link --- */
      '.cat-desc-preview{padding:4px 10px 8px;',
        'font-size:12px;line-height:1.6;color:rgba(240,240,246,0.6);',
        'display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;',
        'overflow:hidden;}',
      '.cat-see-more{display:block;padding:0 10px 10px;',
        'font-size:11.5px;font-weight:700;color:#a78bfa;',
        'background:none;border:none;cursor:pointer;text-align:left;',
        'letter-spacing:.2px;-webkit-tap-highlight-color:transparent;}',
      '.cat-see-more:active{opacity:.7;}',

      /* --- product detail overlay --- */
      '#cat-detail{position:fixed;inset:0;z-index:400;',
        'background:#0e0e14;visibility:hidden;pointer-events:none;',
        'transform:translateY(100%);',
        'transition:transform .32s cubic-bezier(.16,1,.3,1),visibility 0s linear .32s;',
        'display:flex;flex-direction:column;overflow:hidden;',
        'overscroll-behavior:none;}',
      '#cat-detail.open{transform:translateY(0);visibility:visible;pointer-events:auto;',
        'transition:transform .32s cubic-bezier(.16,1,.3,1),visibility 0s;}',
      '#cat-detail-hdr{display:flex;align-items:center;justify-content:space-between;gap:12px;',
        'padding:12px 16px;flex-shrink:0;',
        'border-bottom:1px solid rgba(255,255,255,0.07);}',
      '#cat-detail-back{background:rgba(255,255,255,0.07);border:none;',
        'border-radius:10px;color:#fff;font-size:13px;font-weight:600;',
        'cursor:pointer;padding:7px 14px;display:flex;align-items:center;gap:6px;',
        '-webkit-tap-highlight-color:transparent;}',
      '#cat-detail-back:active{background:rgba(255,255,255,0.14);}',
      '#cat-detail-context{flex:1;min-width:0;max-width:none;font-size:10px;',
        'font-weight:650;color:rgba(240,240,246,0.48);text-align:center;',
        'white-space:normal;line-height:1.25;}',
      '.cat-detail-head-action{flex-shrink:0;border:1px solid rgba(255,255,255,0.12);',
        'border-radius:9px;padding:8px 9px;background:rgba(255,255,255,0.06);',
        'color:#f0f0f6;font-size:11px;font-weight:750;cursor:pointer;',
        '-webkit-tap-highlight-color:transparent;}',
      '.cat-detail-head-action:active{opacity:.75;}',
      '@media(max-width:420px){#cat-detail-hdr{gap:8px;padding:10px 8px;}#cat-detail-back{padding:8px 9px;font-size:11px;}#cat-detail-context{font-size:9px;} .cat-detail-head-action{padding:8px 7px;font-size:10px;}}',
      '#cat-detail-scroll{flex:1;overflow-y:auto;',
        '-webkit-overflow-scrolling:touch;',
        'overscroll-behavior:contain;',
        /* pan-y: scroll container only responds to vertical gestures.
         * Horizontal swipes inside the hero are handled by pointer events. */
        'touch-action:pan-y;}',
      /* Hero swipe strip on detail page */
      '#cat-detail-hero{position:relative;width:100%;aspect-ratio:4/3;',
        'background:rgba(255,255,255,0.04);flex-shrink:0;cursor:grab;',
        /* touch-action:none gives pointer events full control of this element.
         * Without this, Android Chrome treats pointermove as passive and ignores
         * e.preventDefault(), causing the scroll container to capture horizontal
         * swipes and scroll the page sideways instead of swiping the image. */
        'touch-action:none;}',
      '#cat-detail-hero:active{cursor:grabbing;}',
      '#cat-detail-hero .cat-swipe-track{height:100%;}',
      '#cat-detail-hero-single{width:100%;aspect-ratio:4/3;',
        'object-fit:cover;display:block;cursor:zoom-in;}',
      '#cat-detail-hero-emoji{width:100%;aspect-ratio:4/3;',
        'display:flex;align-items:center;justify-content:center;',
        'font-size:72px;background:rgba(255,255,255,0.04);}',
      /* Detail info section */
      '#cat-detail-info{padding:16px 16px 0;}',
      '#cat-detail-cat{font-size:10px;font-weight:700;letter-spacing:.7px;',
        'text-transform:uppercase;color:rgba(240,240,246,0.35);margin-bottom:4px;}',
      '#cat-detail-name{font-size:24px;font-weight:900;color:#fff;',
        'letter-spacing:-.7px;line-height:1.16;margin-bottom:10px;',
        'text-shadow:0 2px 18px rgba(167,139,250,0.24);}',
      '#cat-detail-price{font-size:22px;font-weight:800;color:#a78bfa;',
        'letter-spacing:-.4px;margin-bottom:6px;}',
      '#cat-detail-stock{font-size:12px;font-weight:700;color:#10b981;margin-bottom:12px;}',
      '#cat-detail-stock.low{color:#f59e0b;}',
      '#cat-detail-stock.oos{color:#ef4444;}',
      /* Description on detail page */
      '#cat-detail-desc{font-size:14px;line-height:1.7;',
        'color:rgba(240,240,246,0.72);',
        'padding:12px 16px;',
        'border-top:1px solid rgba(255,255,255,0.06);}',
      /* Purchase controls */
      '#cat-detail-buy{padding:16px;flex-shrink:0;',
        'border-top:1px solid rgba(255,255,255,0.07);',
        'background:#0e0e14;',
        'padding-bottom:max(16px,env(safe-area-inset-bottom));}',
      '#cat-detail-qty-row{display:flex;align-items:center;gap:12px;margin-bottom:12px;}',
      '#cat-detail-qty-label{font-size:13px;font-weight:600;',
        'color:rgba(240,240,246,0.5);flex:1;}',
      '#cat-detail-qty-controls{display:flex;align-items:center;gap:10px;}',
      '.cat-dqbtn{width:34px;height:34px;border-radius:10px;border:none;',
        'background:rgba(255,255,255,0.09);color:#fff;',
        'font-size:18px;font-weight:700;cursor:pointer;',
        'display:flex;align-items:center;justify-content:center;',
        '-webkit-tap-highlight-color:transparent;}',
      '.cat-dqbtn:active{background:rgba(255,255,255,0.18);}',
      '.cat-dqbtn:disabled{opacity:.28;cursor:not-allowed;}',
      '#cat-detail-qty-val{font-size:16px;font-weight:800;color:#fff;',
        'min-width:28px;text-align:center;}',
      '#cat-detail-add-btn{width:100%;padding:15px;border-radius:14px;border:1px solid #25d366;',
        'background:#25d366;color:#062b16;',
        'font-size:15px;font-weight:800;cursor:pointer;',
        'transition:all .15s;letter-spacing:-.2px;',
        '-webkit-tap-highlight-color:transparent;}',
      '#cat-detail-add-btn:active{opacity:.85;}',
      '#cat-detail-add-btn:disabled{opacity:.4;cursor:not-allowed;}',
      /* Premium product detail and cart continuity — presentation only */
      '#cat-detail{background:#0b0b10;}',
      '#cat-detail-hdr{position:relative;z-index:2;min-height:58px;padding:10px 16px;background:rgba(11,11,16,.98);border-bottom-color:rgba(255,255,255,.09);}',
      '#cat-detail-back{min-height:40px;padding:9px 13px;border:1px solid rgba(255,255,255,.10);background:rgba(255,255,255,.055);font-weight:750;}',
      '#cat-detail-hero{aspect-ratio:1/1;max-height:420px;background:radial-gradient(ellipse at center,#22222d 0%,#12121a 72%);}',
      '#cat-detail-hero-single{aspect-ratio:1/1;object-fit:contain!important;padding:14px;background:radial-gradient(ellipse at center,#22222d 0%,#12121a 72%);}',
      '#cat-detail-hero .cat-swipe-slide{background:radial-gradient(ellipse at center,#22222d 0%,#12121a 72%);}',
      '#cat-detail-hero .cat-swipe-slide img{object-fit:contain!important;padding:14px;}',
      '#cat-detail-info{padding:20px 20px 4px;}',
      '#cat-detail-cat{font-size:10px;letter-spacing:1.1px;color:rgba(240,240,246,.52);margin-bottom:7px;}',
      '#cat-detail-name{font-size:clamp(25px,6vw,32px);letter-spacing:-.85px;line-height:1.12;margin-bottom:12px;text-shadow:none;}',
      '#cat-detail-price{font-size:27px;font-weight:900;letter-spacing:-.8px;color:#b79fff;margin-bottom:7px;}',
      '#cat-detail-stock{display:inline-flex;width:fit-content;padding:5px 9px;border-radius:100px;background:rgba(16,185,129,.10);border:1px solid rgba(16,185,129,.20);font-size:11px;margin-bottom:14px;}',
      '#cat-detail-stock.low{background:rgba(245,158,11,.10);border-color:rgba(245,158,11,.22);}',
      '#cat-detail-stock.oos{background:rgba(239,68,68,.10);border-color:rgba(239,68,68,.22);}',
      '#cat-detail-desc{padding:16px 20px 20px;font-size:14px;line-height:1.75;color:rgba(240,240,246,.76);border-top-color:rgba(255,255,255,.08);}',
      '#cat-detail-buy{padding:14px 18px max(16px,env(safe-area-inset-bottom));background:rgba(14,14,20,.98);border-top-color:rgba(255,255,255,.10);box-shadow:0 -8px 28px rgba(0,0,0,.18);}',
      '#cat-detail-qty-row{margin-bottom:12px;}',
      '#cat-detail-qty-label{font-size:12px;letter-spacing:.2px;color:rgba(240,240,246,.68);}',
      '.cat-dqbtn{width:40px;height:40px;border:1px solid rgba(255,255,255,.10);border-radius:12px;background:rgba(255,255,255,.075);}',
      '#cat-detail-qty-controls{gap:12px;}',
      '#cat-detail-qty-val{font-size:17px;min-width:30px;}',
      '#cat-detail-add-btn{min-height:52px;padding:14px 18px;border-radius:13px;background:#25d366;border-color:#25d366;color:#062b16;font-size:15px;font-weight:900;box-shadow:0 7px 22px rgba(37,211,102,.18);}',
      '#cat-detail-add-btn:focus-visible,#cat-detail-back:focus-visible,#cat-detail-keep-shopping:focus-visible{outline:2px solid #b79fff;outline-offset:3px;}',
      '#cat-detail-add-btn:active{transform:scale(.985);opacity:1;}',
      '#cat-detail-keep-shopping{min-height:38px;}',
      '#cat-cart-bar{padding:9px 14px max(12px,env(safe-area-inset-bottom));background:rgba(11,11,16,.96);border-top-color:rgba(255,255,255,.11);}',
      '#cat-cart-bar-inner{min-height:54px;padding:13px 16px;border-radius:13px;background:linear-gradient(135deg,#6d28d9,#5b21b6);box-shadow:0 7px 24px rgba(91,33,182,.28);}',
      '#cat-cart-label{font-size:14px;font-weight:800;}',
      '#cat-cart-total-preview{font-size:15px;font-weight:850;}',
      '#cat-cart-drawer{max-height:min(88dvh,760px);background:#15151d;border-top-left-radius:22px;border-top-right-radius:22px;border-top-color:rgba(255,255,255,.12);}',
      '#cat-cart-dh{padding:17px 18px 14px;}',
      '#cat-cart-title{font-size:19px;letter-spacing:-.35px;}',
      '#cat-cart-close{width:38px;height:38px;border:1px solid rgba(255,255,255,.09);}',
      '#cat-cart-items{padding:8px 0 14px;}',
      '.cart-item{gap:12px;padding:13px 16px;border-bottom-color:rgba(255,255,255,.07);}',
      '.ci-thumb{width:54px;height:54px;border-radius:12px;background:rgba(255,255,255,.07);}',
      '.ci-name{font-size:13px;line-height:1.35;}',
      '.ci-price{font-size:12px;color:rgba(240,240,246,.72);font-weight:650;}',
      '.ci-controls{gap:5px;}',
      '.qty-btn{width:32px;height:32px;border:1px solid rgba(255,255,255,.09);border-radius:10px;}',
      '.qty-val{min-width:18px;font-size:13px;}',
      '.ci-remove{width:30px;height:30px;border:1px solid rgba(239,68,68,.14);}',
      '#cat-cart-footer{padding:16px 18px max(18px,env(safe-area-inset-bottom));background:#111118;border-top-color:rgba(255,255,255,.10);}',
      '#cat-total-row{margin-bottom:14px;}',
      '#cat-total-label{font-size:13px;color:rgba(240,240,246,.68);}',
      '#cat-total-amount{font-size:23px;letter-spacing:-.6px;}',
      '#cat-continue-shopping{min-height:46px;border-radius:12px;border-color:rgba(255,255,255,.13);background:rgba(255,255,255,.055);font-size:13px;font-weight:800;}',
      '#cat-checkout-btn{min-height:54px;border-radius:13px;background:#25d366;color:#062b16;box-shadow:0 6px 20px rgba(37,211,102,.18);font-size:15px;font-weight:900;}',
      '#cat-checkout-btn:active{transform:scale(.985);}',
      '@media(min-width:700px){#cat-detail{left:50%;right:auto;width:min(100%,760px);transform:translate(-50%,100%);border-left:1px solid rgba(255,255,255,.08);border-right:1px solid rgba(255,255,255,.08);}#cat-detail.open{transform:translate(-50%,0);}#cat-detail-hero{max-height:460px;}#cat-cart-drawer{left:50%;right:auto;width:min(100%,640px);transform:translate(-50%,100%);border:1px solid rgba(255,255,255,.10);border-bottom:0;}#cat-cart-overlay.open #cat-cart-drawer{transform:translate(-50%,0);}}',
      '@media(max-width:380px){#cat-detail-hdr{padding-left:8px;padding-right:8px;}#cat-detail-info{padding-left:16px;padding-right:16px;}#cat-detail-desc{padding-left:16px;padding-right:16px;}#cat-detail-buy{padding-left:14px;padding-right:14px;}.cart-item{gap:8px;padding-left:12px;padding-right:12px;}.ci-thumb{width:46px;height:46px;}.ci-controls{gap:3px;}.qty-btn{width:28px;height:28px;}}',
      '@media(prefers-reduced-motion:reduce){#cat-detail,#cat-detail.open,#cat-cart-drawer,#cat-cart-overlay,#cat-cart-bar,#cat-cart-bar-inner{transition:none!important;}}',
    ].join('');
    document.head.appendChild(s);
  }

  /* ── 5. BUILD HTML SHELL ─────────────────────────────────────────────── */
  // All structure created via createElement — no innerHTML with user data.

  function buildShell() {
    // Remove landing page / any existing catalog
    var existing = document.getElementById('qs-catalog');
    if (existing) existing.remove();

    var root = document.createElement('div');
    root.id = 'qs-catalog';

    // ── HERO — scrolls away naturally, not sticky
    var hero = document.createElement('div');
    hero.id = 'cat-hero';

    var banner = document.createElement('div');
    banner.id = 'cat-hdr-banner';
    banner.className = 'no-image';
    banner.setAttribute('aria-hidden', 'true');
    hero.appendChild(banner);

    var scrim = document.createElement('div');
    scrim.id = 'cat-hdr-scrim';
    scrim.setAttribute('aria-hidden', 'true');
    hero.appendChild(scrim);

    var expanded = document.createElement('div');
    expanded.id = 'cat-hdr-expanded';

    var avatar = document.createElement('div');
    avatar.id = 'cat-avatar';
    avatar.setAttribute('aria-hidden', 'true');

    var sname = document.createElement('div');
    sname.id = 'cat-store-name';
    sname.textContent = 'Loading…';

    var hdrMeta = document.createElement('div');
    hdrMeta.id = 'cat-hdr-meta';
    var ssub = document.createElement('div');
    ssub.id = 'cat-store-sub';
    ssub.textContent = 'WhatsApp catalog';
    var sloc = document.createElement('div');
    sloc.id = 'cat-store-location';
    var sstat = document.createElement('div');
    sstat.id = 'cat-status';
    var dot = document.createElement('span');
    dot.className = 'cat-live-dot';
    dot.setAttribute('aria-hidden', 'true');
    var stxt = document.createElement('span');
    stxt.id = 'cat-status-text';
    stxt.textContent = 'OPEN NOW';
    sstat.appendChild(dot);
    sstat.appendChild(stxt);
    hdrMeta.appendChild(ssub);
    hdrMeta.appendChild(sloc);
    hdrMeta.appendChild(sstat);

    var taglineEl = document.createElement('p');
    taglineEl.id = 'cat-tagline';
    taglineEl.setAttribute('aria-label', 'Store tagline');

    expanded.appendChild(avatar);
    expanded.appendChild(sname);
    expanded.appendChild(hdrMeta);
    expanded.appendChild(taglineEl);
    hero.appendChild(expanded);
    root.appendChild(hero);

    // ── STICKY BAR — always 56px, transparent until scrolled past hero
    var hdr = document.createElement('header');
    hdr.id = 'cat-hdr';
    hdr.setAttribute('role', 'banner');

    var compact = document.createElement('div');
    compact.id = 'cat-hdr-compact';

    var avatarSm = document.createElement('div');
    avatarSm.id = 'cat-avatar-sm';
    avatarSm.setAttribute('aria-hidden', 'true');

    var nameSm = document.createElement('div');
    nameSm.id = 'cat-name-sm';
    nameSm.textContent = 'Loading…';

    var sstatSm = document.createElement('div');
    sstatSm.id = 'cat-status-sm';
    sstatSm.className = 'cat-status-pill';
    var dotSm = document.createElement('span');
    dotSm.className = 'cat-live-dot';
    dotSm.setAttribute('aria-hidden', 'true');
    var stxtSm = document.createElement('span');
    stxtSm.textContent = 'OPEN NOW';
    sstatSm.appendChild(dotSm);
    sstatSm.appendChild(stxtSm);

    compact.appendChild(avatarSm);
    compact.appendChild(nameSm);
    compact.appendChild(sstatSm);
    hdr.appendChild(compact);
    root.appendChild(hdr);

    // Marketplace entry keeps checkout visible at the top while browsing this
    // vendor. The cart itself remains store-scoped by scopeCartToStore().
    if (MARKET_ORIGIN) {
      var marketCart = document.createElement('div');
      marketCart.id = 'cat-market-cart';
      marketCart.setAttribute('aria-label', 'Marketplace order cart');
      var marketCopy = document.createElement('div');
      marketCopy.id = 'cat-market-cart-copy';
      var marketLabel = document.createElement('div');
      marketLabel.id = 'cat-market-cart-label';
      marketLabel.textContent = 'Your order from this store';
      var marketSummary = document.createElement('div');
      marketSummary.id = 'cat-market-cart-summary';
      marketSummary.textContent = 'Cart is for this store only · 0 items';
      marketCopy.appendChild(marketLabel);
      marketCopy.appendChild(marketSummary);
      var marketCartBtn = document.createElement('button');
      marketCartBtn.id = 'cat-market-cart-btn';
      marketCartBtn.type = 'button';
      marketCartBtn.textContent = 'Review & checkout';
      marketCartBtn.disabled = true;
      marketCartBtn.addEventListener('click', openCartDrawer);
      marketCart.appendChild(marketCopy);
      marketCart.appendChild(marketCartBtn);
      root.appendChild(marketCart);
    }

    // Search
    var sw = document.createElement('div');
    sw.id = 'cat-search-wrap';
    var si = document.createElement('input');
    si.id = 'cat-search';
    si.type = 'search';
    si.placeholder = 'Search products…';
    si.setAttribute('aria-label', 'Search products');
    si.setAttribute('autocomplete', 'off');
    si.setAttribute('spellcheck', 'false');
    sw.appendChild(si);
    root.appendChild(sw);

    // Category chips
    var chips = document.createElement('div');
    chips.id = 'cat-chips';
    chips.setAttribute('role', 'list');
    chips.setAttribute('aria-label', 'Filter by category');
    root.appendChild(chips);

    // Results bar
    var rb = document.createElement('div');
    rb.id = 'cat-results-bar';
    root.appendChild(rb);

    // Skeleton placeholders (shown during fetch)
    var skels = document.createElement('div');
    skels.id = 'cat-skeletons';
    for (var sk = 0; sk < 6; sk++) {
      var sc = document.createElement('div');
      sc.className = 'cat-skel';
      var st = document.createElement('div'); st.className = 'cat-skel-thumb';
      var sl = document.createElement('div'); sl.className = 'cat-skel-lines';
      var sl1 = document.createElement('div'); sl1.className = 'cat-skel-line';
      var sl2 = document.createElement('div'); sl2.className = 'cat-skel-line short';
      var sb2 = document.createElement('div'); sb2.className = 'cat-skel-btn';
      sl.appendChild(sl1); sl.appendChild(sl2);
      sc.appendChild(st); sc.appendChild(sl); sc.appendChild(sb2);
      skels.appendChild(sc);
    }
    root.appendChild(skels);

    // Product grid
    var grid = document.createElement('div');
    grid.id = 'cat-grid';
    grid.setAttribute('role', 'list');
    grid.setAttribute('aria-label', 'Products');
    root.appendChild(grid);

    // Empty state
    var empty = document.createElement('div');
    empty.id = 'cat-empty';
    empty.setAttribute('role', 'status');
    var ei = document.createElement('div'); ei.className = 'cat-state-icon'; ei.textContent = '📦';
    var et = document.createElement('div'); et.className = 'cat-state-title'; et.textContent = 'No products found';
    var es = document.createElement('div'); es.className = 'cat-state-sub';
    es.textContent = 'Try a different search or category filter.';
    empty.appendChild(ei); empty.appendChild(et); empty.appendChild(es);
    root.appendChild(empty);

    // Error state
    var err = document.createElement('div');
    err.id = 'cat-error';
    err.setAttribute('role', 'alert');
    var erri = document.createElement('div'); erri.className = 'cat-state-icon'; erri.textContent = '⚠️';
    var errt = document.createElement('div'); errt.className = 'cat-state-title'; errt.textContent = 'Catalog unavailable';
    var errs = document.createElement('div'); errs.className = 'cat-state-sub';
    errs.id = 'cat-error-msg';
    errs.textContent = 'This link may have expired or the store may be offline.';
    var errBtn = document.createElement('button');
    errBtn.id = 'cat-error-retry';
    errBtn.textContent = 'Retry';
    errBtn.style.cssText =
      'margin-top:20px;padding:11px 28px;border-radius:8px;border:1px solid rgba(255,255,255,0.15);' +
      'background:rgba(255,255,255,0.07);color:#fff;font-size:14px;font-weight:700;cursor:pointer;';
    errBtn.addEventListener('click', function () {
      err.classList.remove('show');
      _catalogInitDone = false;
      initCatalog();
    });
    err.appendChild(erri); err.appendChild(errt); err.appendChild(errs); err.appendChild(errBtn);
    root.appendChild(err);

    // Soft gate (vendor not yet active — shows identity + WhatsApp CTA)
    var sg = document.createElement('div');
    sg.id = 'cat-soft-gate';
    sg.setAttribute('role', 'status');
    var sgi = document.createElement('div'); sgi.id = 'cat-soft-gate-icon'; sgi.textContent = '🔒';
    var sgt = document.createElement('div'); sgt.id = 'cat-soft-gate-title'; sgt.textContent = 'Store not yet open';
    var sgs = document.createElement('div'); sgs.id = 'cat-soft-gate-sub';
    sgs.textContent = 'This vendor hasn\'t activated their catalog yet. If you can, kindly reach them directly on WhatsApp.';
    sg.appendChild(sgi); sg.appendChild(sgt); sg.appendChild(sgs);
    // WhatsApp CTA appended dynamically by showSoftGate() once we have phone + store name
    root.appendChild(sg);

    // Cart bar (sticky bottom)
    var bar = document.createElement('div');
    bar.id = 'cat-cart-bar';
    bar.setAttribute('role', 'button');
    bar.setAttribute('aria-label', 'View your cart');
    bar.setAttribute('tabindex', '0');
    var bari = document.createElement('div');
    bari.id = 'cat-cart-bar-inner';
    var barl = document.createElement('div');
    barl.id = 'cat-cart-left';
    var badge = document.createElement('div');
    badge.id = 'cat-cart-badge';
    badge.setAttribute('aria-live', 'polite');
    var blabel = document.createElement('div');
    blabel.id = 'cat-cart-label';
    blabel.textContent = 'View Cart';
    barl.appendChild(badge);
    barl.appendChild(blabel);
    var bprice = document.createElement('div');
    bprice.id = 'cat-cart-total-preview';
    bari.appendChild(barl);
    bari.appendChild(bprice);
    bar.appendChild(bari);
    document.body.appendChild(bar); // outside root so it overlays correctly

    // Cart drawer overlay
    var overlay = document.createElement('div');
    overlay.id = 'cat-cart-overlay';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-labelledby', 'cat-cart-title');
    overlay.setAttribute('aria-hidden', 'true');
    var drawer = document.createElement('div');
    drawer.id = 'cat-cart-drawer';
    // Drawer header
    var dh = document.createElement('div');
    dh.id = 'cat-cart-dh';
    var dt = document.createElement('h2');
    dt.id = 'cat-cart-title';
    dt.textContent = 'Your Cart';
    var dc = document.createElement('button');
    dc.id = 'cat-cart-close';
    dc.type = 'button';
    dc.setAttribute('aria-label', 'Close cart');
    dc.textContent = '✕';
    dh.appendChild(dt);
    dh.appendChild(dc);
    // Drawer items
    var ditems = document.createElement('div');
    ditems.id = 'cat-cart-items';
    // Drawer footer
    var dfoot = document.createElement('div');
    dfoot.id = 'cat-cart-footer';
    var dtotalrow = document.createElement('div');
    dtotalrow.id = 'cat-total-row';
    var dtlabel = document.createElement('span');
    dtlabel.id = 'cat-total-label';
    dtlabel.textContent = 'Total';
    var dtamt = document.createElement('span');
    dtamt.id = 'cat-total-amount';
    dtotalrow.appendChild(dtlabel);
    dtotalrow.appendChild(dtamt);
    var chkbtn = document.createElement('button');
    chkbtn.id = 'cat-checkout-btn';
    chkbtn.type = 'button';
    chkbtn.setAttribute('aria-label', 'Send order via WhatsApp');
    // WhatsApp icon SVG (static, no user data)
    var waSvgNS = 'http://www.w3.org/2000/svg';
    var waSvg = document.createElementNS(waSvgNS, 'svg');
    waSvg.setAttribute('viewBox','0 0 24 24'); waSvg.setAttribute('fill','currentColor');
    waSvg.setAttribute('width','18'); waSvg.setAttribute('height','18');
    waSvg.setAttribute('aria-hidden','true');
    var waPath = document.createElementNS(waSvgNS, 'path');
    waPath.setAttribute('d','M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z');
    waSvg.appendChild(waPath);
    chkbtn.appendChild(waSvg);
    chkbtn.appendChild(document.createTextNode(' Order via WhatsApp'));

    var continueShoppingBtn = document.createElement('button');
    continueShoppingBtn.id = 'cat-continue-shopping';
    continueShoppingBtn.type = 'button';
    continueShoppingBtn.textContent = 'Continue shopping in this store';
    continueShoppingBtn.addEventListener('click', function () { closeCartDrawer(); });

    dfoot.appendChild(dtotalrow);
    dfoot.appendChild(continueShoppingBtn);
    dfoot.appendChild(chkbtn);
    drawer.appendChild(dh);
    drawer.appendChild(ditems);
    drawer.appendChild(dfoot);
    overlay.appendChild(drawer);
    document.body.appendChild(overlay); // outside root, full screen

    // Lightbox
    var lb = document.createElement('div');
    lb.id = 'cat-lightbox';
    lb.setAttribute('role', 'dialog');
    lb.setAttribute('aria-modal', 'true');
    lb.setAttribute('aria-label', 'Product image');
    var lbc = document.createElement('button');
    lbc.id = 'cat-lb-close';
    lbc.type = 'button';
    lbc.setAttribute('aria-label', 'Close image');
    lbc.textContent = '✕';
    var lbimg = document.createElement('img');
    lbimg.id = 'cat-lb-img';
    lbimg.alt = '';
    var lbnav = document.createElement('div');
    lbnav.id = 'cat-lb-nav';
    var lbprevBtn = document.createElement('button');
    lbprevBtn.id = 'cat-lb-prev';
    lbprevBtn.type = 'button';
    lbprevBtn.className = 'cat-lb-arr';
    lbprevBtn.setAttribute('aria-label', 'Previous image');
    lbprevBtn.textContent = '‹';
    var lbctr = document.createElement('span');
    lbctr.id = 'cat-lb-counter';
    lbctr.textContent = '1 / 2';
    var lbnextBtn = document.createElement('button');
    lbnextBtn.id = 'cat-lb-next';
    lbnextBtn.type = 'button';
    lbnextBtn.className = 'cat-lb-arr';
    lbnextBtn.setAttribute('aria-label', 'Next image');
    lbnextBtn.textContent = '›';
    lbnav.appendChild(lbprevBtn);
    lbnav.appendChild(lbctr);
    lbnav.appendChild(lbnextBtn);
    lb.appendChild(lbc);
    lb.appendChild(lbimg);
    lb.appendChild(lbnav);
    document.body.appendChild(lb);

    // Branding CTA footer — links to landing page
    var brand = document.createElement('div');
    brand.id = 'cat-branding';
    var brandLink = document.createElement('a');
    brandLink.id = 'cat-branding-link';
    brandLink.href = window.location.origin + '/';
    brandLink.target = '_blank';
    brandLink.rel = 'noopener noreferrer';
    brandLink.setAttribute('aria-label', 'Create your own catalog with QuickShop');
    var brandTop = document.createElement('div');
    brandTop.id = 'cat-branding-label';
    brandTop.textContent = 'Want a catalog like this?';
    var brandBtn = document.createElement('div');
    brandBtn.id = 'cat-branding-btn';
    brandBtn.textContent = 'Create yours free → QuickShop';
    brandLink.appendChild(brandTop);
    brandLink.appendChild(brandBtn);
    brand.appendChild(brandLink);
    root.appendChild(brand);

    document.body.appendChild(root);
    return root;
  }

  /* ── 6. SHOW ERROR STATE ─────────────────────────────────────────────── */

  function showError(msg) {
    var skels = document.getElementById('cat-skeletons');
    var grid  = document.getElementById('cat-grid');
    var err   = document.getElementById('cat-error');
    var emsg  = document.getElementById('cat-error-msg');
    if (skels) skels.style.display = 'none';
    if (grid)  grid.style.display  = 'none';
    if (emsg && msg) emsg.textContent = msg;
    if (err) err.classList.add('show');
  }

  // showSoftGate — called when is_active === false.
  // Renders vendor identity (already in header) + a WhatsApp CTA panel,
  // then blurs the grid so it is visible but non-interactive (soft lock).
  function showSoftGate(storeName, phone) {
    // Hide skeletons
    var skels = document.getElementById('cat-skeletons');
    if (skels) skels.style.display = 'none';

    // Blur + disable grid interaction (products may have loaded — we still hide them)
    var grid = document.getElementById('cat-grid');
    if (grid) grid.classList.add('qs-gated');

    // Hide the cart bar — no ordering while gated
    var cartBar = document.getElementById('cat-cart-bar');
    if (cartBar) cartBar.style.display = 'none';

    // Update status pill to reflect closed state
    var stxt = document.getElementById('cat-status-text');
    var sstat = document.getElementById('cat-status');
    if (stxt) stxt.textContent = 'NOT ACTIVE';
    if (sstat) {
      sstat.style.background = 'rgba(239,68,68,0.1)';
      sstat.style.borderColor = 'rgba(239,68,68,0.25)';
    }
    var dot = sstat && sstat.querySelector('.cat-live-dot');
    if (dot) { dot.style.background = '#ef4444'; dot.style.boxShadow = 'none'; }

    // Show soft gate panel
    var sg = document.getElementById('cat-soft-gate');
    if (!sg) return;
    sg.classList.add('show');

    // Append WhatsApp CTA if we have a phone number
    if (phone) {
      var waMsg = 'Hi! I found your QuickShop catalog. Are you accepting orders?';
      var waHref = 'https://wa.me/' + phone + '?text=' + encodeURIComponent(waMsg);
      var waBtn = document.createElement('a');
      waBtn.id = 'cat-soft-gate-wa';
      waBtn.href = waHref;
      waBtn.target = '_blank';
      waBtn.rel = 'noopener noreferrer';
      waBtn.setAttribute('aria-label', 'Contact ' + (storeName || 'vendor') + ' on WhatsApp');
      // WhatsApp SVG icon (same as checkout button)
      var waNS = 'http://www.w3.org/2000/svg';
      var waSvg = document.createElementNS(waNS, 'svg');
      waSvg.setAttribute('viewBox','0 0 24 24'); waSvg.setAttribute('fill','currentColor');
      waSvg.setAttribute('width','18'); waSvg.setAttribute('height','18');
      waSvg.setAttribute('aria-hidden','true');
      var waPath = document.createElementNS(waNS, 'path');
      waPath.setAttribute('d','M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413Z');
      waSvg.appendChild(waPath);
      waBtn.appendChild(waSvg);
      waBtn.appendChild(document.createTextNode(' Chat on WhatsApp'));
      sg.appendChild(waBtn);
    }
  }

  /* ── 7. STORE RESOLUTION ─────────────────────────────────────────────── */
  // Returns effectiveStoreId string or null.

  // UUID pattern — 8-4-4-4-12 hex chars
  var _uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  // Profile cache — set by resolveStore when it fetches the full profile
  // during slug resolution.  Consumed once by fetchProfile to skip a
  // redundant network call.  UUID paths do not set this.
  var _resolvedProfile = null;

  async function resolveStore(client) {
    if (STORE_ID) {
      if (!_validStoreId) {
        showError('Invalid store link. Please ask the seller for a valid link.');
        return null;
      }

      // If it looks like a UUID, use it directly as the user_id
      if (_uuidPattern.test(STORE_ID)) return STORE_ID;

      // Treat as business slug — try public_catalog_profiles view first
      // (anon SELECT granted on view), fall back to profiles table
      try {
        // Try view first — anon readable.
        // SELECT * instead of SELECT id so we can cache the full profile
        // and skip the subsequent fetchProfile network call (saves 1 RTT).
        var sr = await client
          .from('public_catalog_profiles')
          .select('*')
          .eq(CATALOG_IDENTITY_COLUMN, STORE_ID)
          .maybeSingle();

        if (!sr.error && sr.data && sr.data.id) {
          _resolvedProfile = sr.data; // cache — fetchProfile will consume this
          return sr.data.id;
        }

        // The clean public identity exists only in the public projection.
        // Do not fall back to legacy profiles.slug: equal text must never
        // redirect a clean public URL to a different vendor.
        var sr2 = null;
        if (!IS_PUBLIC_SLUG) {
          sr2 = await client
            .from('profiles')
            .select('id')
            .eq('slug', STORE_ID)
            .maybeSingle();
          if (!sr2.error && sr2.data && sr2.data.id) return sr2.data.id;
        }

        if (sr.error) console.error('[Catalog] View slug lookup:', sr.error.message);
        if (sr2 && sr2.error) console.error('[Catalog] Table slug lookup:', sr2.error.message);

        showError('Store not found. Please ask the seller for a new link.');
        return null;
      } catch (e) {
        console.error('[Catalog] Slug lookup threw:', e);
        showError('Could not load store. Please check your connection.');
        return null;
      }
    }

    // Fall back to opaque token → share_links table lookup
    if (!TOKEN) return null;
    try {
      var r = await client
        .rpc('resolve_share_link', { p_token: TOKEN })
        .maybeSingle();
      if (r.error || !r.data) return null;
      if (r.data.expires_at && new Date(r.data.expires_at) < new Date()) {
        showError('This catalog link has expired. Please ask the seller for a new one.');
        return null;
      }
      return r.data.store_id || null;
    } catch (e) {
      return null;
    }
  }

  /* ── 8. RENDER CATEGORY CHIPS ───────────────────────────────────────── */

  var activeCategory = 'All';
  var allProducts    = [];
  var searchQuery    = '';

  // ── Incremental storefront freshness cache ───────────────────────────────
  // The public storefront is standalone and does not use the logged-in
  // vendor IndexedDB. Keep its buyer-facing cache deliberately separate.
  // Cached catalogue data is rendered immediately, then a tiny metadata
  // request checks product updated_at values. Only changed/new products are
  // fetched; products that disappeared from the sellable set are removed
  // locally. Full catalogue loading remains the bootstrap/recovery path.
  var CATALOG_CACHE_PREFIX = 'qs_catalog_cache_v1:';
  // Keep a useful snapshot across long gaps; freshness is checked against the
  // compact public metadata on every page entry. The hard limit only bounds
  // abandoned/corruptly old browser storage.
  var CATALOG_CACHE_MAX_AGE = 30 * 24 * 60 * 60 * 1000;
  var CATALOG_CACHE_REVALIDATE_AFTER = 30 * 60 * 1000;

  function catalogCacheKey(input) {
    return CATALOG_CACHE_PREFIX + encodeURIComponent(String(input || '').slice(0, 160));
  }

  // A confirmed missing/mismatched slug disproves the cached vendor identity.
  // Do not apply this to lookup failures: the snapshot remains useful offline.
  function invalidateCatalogCacheForSlugOwner(input, ownerState) {
    if (ownerState !== 'missing' && ownerState !== 'mismatch') return false;
    try {
      localStorage.removeItem(catalogCacheKey(input));
      return true;
    } catch (_) {
      return false;
    }
  }

  function readCatalogCache(input) {
    try {
      var raw = localStorage.getItem(catalogCacheKey(input));
      if (!raw) return null;
      var parsed = JSON.parse(raw);
      if (!parsed || parsed.version !== 1 || !parsed.storeId ||
          !Array.isArray(parsed.products) || !Array.isArray(parsed.meta)) return null;
      var cacheAge = Date.now() - Number(parsed.savedAt || 0);
      if (!Number.isFinite(cacheAge) || cacheAge < 0 || cacheAge > CATALOG_CACHE_MAX_AGE) return null;
      var profileCheckedAt = Number(parsed.profileCheckedAt || parsed.savedAt || 0);
      var profileAge = Date.now() - profileCheckedAt;
      parsed.isStale = !Number.isFinite(profileAge) || profileAge < 0 ||
        profileAge > CATALOG_CACHE_REVALIDATE_AFTER;
      return parsed;
    } catch (_) {
      return null;
    }
  }

  function buildCatalogMeta(products) {
    return (Array.isArray(products) ? products : []).map(function (p) {
      return {
        id: String(p.id || ''),
        updatedAt: p.updated_at || p.updatedAt || null,
        qty: typeof p.qty === 'number' ? p.qty : null
      };
    }).filter(function (m) { return m.id; });
  }

  function writeCatalogCache(input, storeId, profile, products, meta, profileCheckedAt) {
    try {
      var previous = null;
      try {
        var previousRaw = localStorage.getItem(catalogCacheKey(input));
        previous = previousRaw ? JSON.parse(previousRaw) : null;
      } catch (_) {}
      var checkedAt = Number(profileCheckedAt);
      if (!Number.isFinite(checkedAt) || checkedAt <= 0) checkedAt = Number(previous && previous.profileCheckedAt);
      if (!Number.isFinite(checkedAt) || checkedAt <= 0) checkedAt = Number(previous && previous.savedAt);
      if (!Number.isFinite(checkedAt) || checkedAt <= 0) checkedAt = Date.now();
      localStorage.setItem(catalogCacheKey(input), JSON.stringify({
        version: 1,
        savedAt: Date.now(),
        profileCheckedAt: Number.isFinite(checkedAt) ? checkedAt : Date.now(),
        storeId: String(storeId),
        profile: profile || null,
        products: Array.isArray(products) ? products : [],
        meta: Array.isArray(meta) ? meta : buildCatalogMeta(products)
      }));
    } catch (_) {}
  }

  function catalogProductSelect() {
    // Match the public_catalog_products projection exactly; created_at is not
    // exposed by that view and is not required by storefront rendering.
    return 'id, user_id, name, price, qty, category, image_url, image_url2, icon, description, updated_at';
  }

  // Resolve a slug to its current canonical owner without downloading product rows.
  // This protects slug-keyed browser caches when a vendor renames their store and
  // the old, now-free slug is later claimed by another vendor.
  async function fetchCatalogSlugProfile(client, slug, timeoutMs, identityColumn) {
    var Controller = typeof AbortController === 'function' ? AbortController : null;
    var controller = Controller ? new Controller() : null;
    var builder = client
      .from('public_catalog_profiles')
      .select('id, business_name, name, tagline, is_active, is_founder, subscription_expires, location, delivery_available, avatar_url, slug, public_slug')
      .eq(identityColumn === 'public_slug' ? 'public_slug' : 'slug', slug);
    if (controller && typeof builder.abortSignal === 'function') {
      builder.abortSignal(controller.signal);
    }

    var timer = null;
    var timeout = new Promise(function (_, reject) {
      timer = setTimeout(function () {
        if (controller) controller.abort();
        reject(new Error('Store identity lookup timed out'));
      }, Number(timeoutMs) > 0 ? Number(timeoutMs) : 5000);
    });
    try {
      return await Promise.race([builder.maybeSingle(), timeout]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function classifyCachedCatalogSlugOwner(cachedStoreId, lookupResult) {
    if (!lookupResult || lookupResult.error) return 'unavailable';
    var ownerId = lookupResult.data && lookupResult.data.id;
    if (!ownerId) return 'missing';
    return String(ownerId) === String(cachedStoreId) ? 'match' : 'mismatch';
  }

  async function fetchCatalogProductMeta(client, storeId) {
    return client
      .from('public_catalog_products')
      .select('id, updated_at, qty')
      .eq('user_id', storeId);
  }

  async function fetchCatalogProfile(client, storeId) {
    return client
      .from('public_catalog_profiles')
      .select('id, business_name, name, tagline, is_active, is_founder, subscription_expires, location, delivery_available, avatar_url, slug, public_slug')
      .eq('id', storeId)
      .maybeSingle();
  }

  async function fetchCatalogProductsByIds(client, storeId, ids) {
    if (!ids || !ids.length) return { data: [], error: null };

    // Keep each PostgREST IN filter bounded, but do not silently truncate a
    // large reconciliation to the first 100 changed products.
    var rows = [];
    for (var offset = 0; offset < ids.length; offset += 100) {
      var batch = await client
        .from('public_catalog_products')
        .select(catalogProductSelect())
        .eq('user_id', storeId)
        .in('id', ids.slice(offset, offset + 100));
      if (batch.error) return { data: null, error: batch.error };
      rows = rows.concat(batch.data || []);
    }
    return { data: rows, error: null };
  }

  function catalogProductForCache(row) {
    if (!row) return null;
    return {
      id: row.id,
      user_id: row.user_id,
      name: row.name,
      price: row.price,
      qty: row.qty,
      category: row.category,
      image_url: row.image_url,
      image_url2: row.image_url2,
      icon: row.icon,
      description: row.description,
      updated_at: row.updated_at || null
    };
  }

  function renderCatalogProductState(storeName) {
    var catSet = {};
    allProducts.forEach(function (p) { if (p.category) catSet[p.category] = true; });
    var categories = Object.keys(catSet).sort();
    renderChips(categories);
    renderGrid();

    var ssub = document.getElementById('cat-store-sub');
    if (ssub) {
      ssub.textContent = allProducts.length + ' product' + (allProducts.length !== 1 ? 's' : '') +
        (MARKET_ORIGIN ? ' · this store only · WhatsApp checkout' : ' · WhatsApp orders');
    }

    refreshCartUI();
  }

  // Realtime changes invalidate any reconciliation that began before the event.
  var _catalogRealtimeRevision = 0;

  async function refreshCatalogIncrementally(client, storeId, cacheInput, cachedMeta, profile, storeName, isBootstrap, profileCheckedAt) {
    var startingRealtimeRevision = _catalogRealtimeRevision;
    try {
      var metaResult = await fetchCatalogProductMeta(client, storeId);
      if (startingRealtimeRevision !== _catalogRealtimeRevision) {
        return { ok: false, changed: false, interrupted: true };
      }
      if (metaResult.error || !Array.isArray(metaResult.data)) {
        return { ok: false, changed: false };
      }

      var nextMeta = buildCatalogMeta(metaResult.data);
      // Only a genuinely fresh full bootstrap may seed fingerprints directly
      // from server metadata. A cache hit with missing fingerprints must derive
      // its baseline from the cached rows so edits are fetched, not blessed.
      var hasBootstrapProducts = Array.isArray(allProducts) && allProducts.length > 0;
      if ((!Array.isArray(cachedMeta) || cachedMeta.length === 0) && hasBootstrapProducts) {
        if (isBootstrap) {
          var bootstrapProfile = profile || null;
          if (!bootstrapProfile) {
            try {
              var bootstrapRaw = localStorage.getItem(catalogCacheKey(cacheInput));
              bootstrapProfile = bootstrapRaw ? (JSON.parse(bootstrapRaw).profile || null) : null;
            } catch (_) {}
          }
          writeCatalogCache(cacheInput, storeId, bootstrapProfile, allProducts, nextMeta, profileCheckedAt);
          return { ok: true, changed: false };
        }
        cachedMeta = buildCatalogMeta(allProducts).map(function (m) {
          return {
            id: m.id,
            updatedAt: m.updatedAt || '__missing_cached_updated_at__',
            qty: m.qty
          };
        });
      }

      var previous = {};
      (Array.isArray(cachedMeta) ? cachedMeta : []).forEach(function (m) {
        if (m && m.id) previous[m.id] = String(m.updatedAt || '') + '|' + String(m.qty == null ? '' : m.qty);
      });

      var currentIds = {};
      var changedIds = [];
      nextMeta.forEach(function (m) {
        currentIds[m.id] = true;
        var fingerprint = String(m.updatedAt || '') + '|' + String(m.qty == null ? '' : m.qty);
        if (previous[m.id] !== fingerprint) changedIds.push(m.id);
      });

      var removedIds = Object.keys(previous).filter(function (id) { return !currentIds[id]; });

      if (changedIds.length) {
        var fetched = await fetchCatalogProductsByIds(client, storeId, changedIds);
        if (startingRealtimeRevision !== _catalogRealtimeRevision) {
          return { ok: false, changed: false, interrupted: true };
        }
        if (fetched.error) return { ok: false, changed: false };

        var fetchedById = {};
        (fetched.data || []).forEach(function (row) {
          fetchedById[String(row.id)] = catalogProductForCache(row);
        });

        var productMap = {};
        allProducts.forEach(function (p) { productMap[String(p.id)] = p; });

        changedIds.forEach(function (id) {
          if (fetchedById[id]) productMap[id] = fetchedById[id];
          else delete productMap[id];
        });
        removedIds.forEach(function (id) { delete productMap[id]; });

        allProducts = Object.keys(productMap).map(function (id) { return productMap[id]; });
        allProducts.sort(function (a, b) {
          return String(a.name || '').localeCompare(String(b.name || ''));
        });

        renderCatalogProductState(storeName);
      } else if (removedIds.length) {
        var productMap2 = {};
        allProducts.forEach(function (p) { productMap2[String(p.id)] = p; });
        removedIds.forEach(function (id) { delete productMap2[id]; });
        allProducts = Object.keys(productMap2).map(function (id) { return productMap2[id]; });
        allProducts.sort(function (a, b) {
          return String(a.name || '').localeCompare(String(b.name || ''));
        });
        renderCatalogProductState(storeName);
      }

      var cacheProfile = profile || null;
      if (!cacheProfile) {
        try {
          var raw = localStorage.getItem(catalogCacheKey(cacheInput));
          cacheProfile = raw ? (JSON.parse(raw).profile || null) : null;
        } catch (_) {}
      }

      // Advance the cache timestamp only after the authoritative metadata
      // request and any changed-row fetches have succeeded.
      writeCatalogCache(cacheInput, storeId, cacheProfile, allProducts, nextMeta, profileCheckedAt);
      return { ok: true, changed: changedIds.length > 0 || removedIds.length > 0 };
    } catch (e) {
      if (!IS_PROD) console.warn('[Catalog] Incremental freshness check failed:', e);
      return { ok: false, changed: false };
    }
  }

  // A Realtime event can invalidate a page-entry metadata probe. The Realtime
  // handler applies the newer row first; retry once against that resulting
  // in-memory baseline. This is deliberately bounded to prevent retry storms.
  async function refreshCatalogIncrementallyWithRetry(client, storeId, cacheInput, cachedMeta, profile, storeName, isBootstrap, profileCheckedAt) {
    var result = await refreshCatalogIncrementally(
      client, storeId, cacheInput, cachedMeta, profile, storeName, isBootstrap, profileCheckedAt
    );
    if (!result || !result.interrupted) return result;

    await new Promise(function (resolve) { setTimeout(resolve, 180); });
    var latestMeta = buildCatalogMeta(allProducts);
    return refreshCatalogIncrementally(
      client, storeId, cacheInput, latestMeta, profile, storeName, isBootstrap, profileCheckedAt
    );
  }

  /* ── PRODUCT DETAIL OVERLAY ─────────────────────────────────────────────
   * Full-screen slide-up overlay. z-index 400 (above cart drawer 300,
   * below lightbox 500). Owns its own swipe strip for hero images.
   * Cart state shared with grid via cartAdd/cartSetQty/refreshCartUI.
   * All user content set via textContent — never innerHTML. */

  var _detailProduct = null; // currently displayed product
  var _detailQty     = 1;    // quantity selector state
  var _detailSwipe   = null; // active swipe gesture state on hero
  var _detailReturnMode = 'store'; // store | market | cart
  var _marketDetailAction = ''; // keep-shopping | checkout | '' (native Back returns to market)

  function buildDetailOverlay() {
    if (document.getElementById('cat-detail')) return;

    var overlay = document.createElement('div');
    overlay.id = 'cat-detail';
    overlay.setAttribute('role', 'dialog');
    overlay.setAttribute('aria-modal', 'true');
    overlay.setAttribute('aria-label', 'Product details');

    // Header: back button
    var hdr = document.createElement('div');
    hdr.id = 'cat-detail-hdr';
    var back = document.createElement('button');
    back.id = 'cat-detail-back';
    back.type = 'button';
    back.setAttribute('aria-label', 'Back to store');
    back.textContent = '← Back to store';

    var context = document.createElement('div');
    context.id = 'cat-detail-context';
    context.hidden = true;

    var keepShoppingBtn = document.createElement('button');
    keepShoppingBtn.id = 'cat-detail-keep-shopping';
    keepShoppingBtn.className = 'cat-detail-head-action';
    keepShoppingBtn.type = 'button';
    keepShoppingBtn.textContent = 'Keep shopping';
    keepShoppingBtn.hidden = true;
    keepShoppingBtn.addEventListener('click', function () {
      if (_detailReturnMode !== 'market') return;
      _marketDetailAction = 'keep-shopping';
      if (history.state && history.state.detailOpen) {
        history.back();
      } else {
        _marketDetailAction = '';
        closeDetailOverlay();
      }
    });

    back.addEventListener('click', function () {
      if (_detailReturnMode === 'market') {
        if (history.state && history.state.detailOpen) {
          history.back();
        } else {
          window.location.replace(MARKET_RETURN_URL || '/search.html');
        }
        return;
      }

      if (history.state && history.state.detailOpen) {
        history.back();
        return;
      }

      var returnMode = _detailReturnMode;
      closeDetailOverlay();
      if (returnMode === 'cart') setTimeout(openCartDrawer, 0);
    });

    hdr.appendChild(back);
    hdr.appendChild(context);
    hdr.appendChild(keepShoppingBtn);
    overlay.appendChild(hdr);

    // Scrollable body
    var scroll = document.createElement('div');
    scroll.id = 'cat-detail-scroll';

    // Hero (image area — filled dynamically by openDetailOverlay)
    var hero = document.createElement('div');
    hero.id = 'cat-detail-hero';
    scroll.appendChild(hero);

    // Info section
    var info = document.createElement('div');
    info.id = 'cat-detail-info';

    var catEl = document.createElement('div');    catEl.id = 'cat-detail-cat';
    var nameEl = document.createElement('div');   nameEl.id = 'cat-detail-name';
    var priceEl = document.createElement('div');  priceEl.id = 'cat-detail-price';
    var stockEl = document.createElement('div');  stockEl.id = 'cat-detail-stock';

    info.appendChild(catEl);
    info.appendChild(nameEl);
    info.appendChild(priceEl);
    info.appendChild(stockEl);
    scroll.appendChild(info);

    // Description (hidden if product has none)
    var descEl = document.createElement('div');
    descEl.id = 'cat-detail-desc';
    scroll.appendChild(descEl);

    overlay.appendChild(scroll);

    // Purchase controls (sticky bottom)
    var buy = document.createElement('div');
    buy.id = 'cat-detail-buy';

    var qtyRow = document.createElement('div');
    qtyRow.id = 'cat-detail-qty-row';
    var qtyLabel = document.createElement('div');
    qtyLabel.id = 'cat-detail-qty-label';
    qtyLabel.textContent = 'Quantity';
    var qtyCtrls = document.createElement('div');
    qtyCtrls.id = 'cat-detail-qty-controls';

    var minusBtn = document.createElement('button');
    minusBtn.className = 'cat-dqbtn';
    minusBtn.id = 'cat-dq-minus';
    minusBtn.type = 'button';
    minusBtn.textContent = '−'; // −
    minusBtn.setAttribute('aria-label', 'Decrease quantity');

    var qtyVal = document.createElement('span');
    qtyVal.id = 'cat-detail-qty-val';
    qtyVal.textContent = '1';

    var plusBtn = document.createElement('button');
    plusBtn.className = 'cat-dqbtn';
    plusBtn.id = 'cat-dq-plus';
    plusBtn.type = 'button';
    plusBtn.textContent = '+';
    plusBtn.setAttribute('aria-label', 'Increase quantity');

    qtyCtrls.appendChild(minusBtn);
    qtyCtrls.appendChild(qtyVal);
    qtyCtrls.appendChild(plusBtn);
    qtyRow.appendChild(qtyLabel);
    qtyRow.appendChild(qtyCtrls);
    buy.appendChild(qtyRow);

    var addBtn = document.createElement('button');
    addBtn.id = 'cat-detail-add-btn';
    addBtn.type = 'button';
    buy.appendChild(addBtn);

    overlay.appendChild(buy);

    // Wire qty buttons. Marketplace handoff pre-seeds the cart, so the detail
    // selector must update the same cart state immediately (not wait for a second
    // "Update Qty" tap or for the buyer to open the cart drawer).
    minusBtn.addEventListener('click', function () {
      if (!_detailProduct) return;
      _detailQty = Math.max(1, _detailQty - 1);
      updateDetailQtyUI();
      if (cart.has(_detailProduct.id)) cartSetQty(_detailProduct.id, _detailQty);
    });
    plusBtn.addEventListener('click', function () {
      if (!_detailProduct) return;
      var maxStock = (typeof _detailProduct.qty === 'number') ? _detailProduct.qty : 999;
      _detailQty = Math.min(_detailQty + 1, maxStock);
      updateDetailQtyUI();
      if (cart.has(_detailProduct.id)) cartSetQty(_detailProduct.id, _detailQty);
    });

    // Checkout commits the selected product and quantity to this store's cart.
    addBtn.addEventListener('click', function () {
      if (!_detailProduct) return;
      if (!cart.has(_detailProduct.id)) cartAdd(_detailProduct);
      cartSetQty(_detailProduct.id, _detailQty);
      updateDetailAddBtnUI();
      refreshCartUI();
      if (_detailReturnMode === 'market' && history.state && history.state.detailOpen) {
        _marketDetailAction = 'checkout';
        history.back();
      } else {
        closeDetailOverlay();
        setTimeout(openCartDrawer, 0);
      }
    });

    // Swipe on hero (same pointer-event pattern as grid cards)
    hero.addEventListener('pointerdown', function (e) {
      var track = hero.querySelector('.cat-swipe-track');
      if (!track) return;
      var imgs = _detailProduct ? [_detailProduct.image_url, _detailProduct.image_url2].filter(Boolean) : [];
      if (imgs.length < 2) return;
      _detailSwipe = {
        startX: e.clientX, startY: e.clientY,
        idx: parseInt(hero.dataset.swipeIdx || '0', 10),
        moved: false, canceled: false
      };
      hero.setPointerCapture(e.pointerId);
    });

    hero.addEventListener('pointermove', function (e) {
      if (!_detailSwipe || _detailSwipe.canceled) return;
      var dx = e.clientX - _detailSwipe.startX;
      var dy = e.clientY - _detailSwipe.startY;
      if (!_detailSwipe.moved && Math.abs(dy) > Math.abs(dx) + 4) {
        _detailSwipe.canceled = true; return;
      }
      if (Math.abs(dx) > 6) {
        _detailSwipe.moved = true;
        e.preventDefault(); // only works because listener is { passive: false }
        var track = hero.querySelector('.cat-swipe-track');
        if (track) {
          var imgs = _detailProduct ? [_detailProduct.image_url, _detailProduct.image_url2].filter(Boolean) : [];
          var base = _detailSwipe.idx * 100;
          var pct = (dx / hero.offsetWidth) * 100;
          if ((_detailSwipe.idx === 0 && dx > 0) || (_detailSwipe.idx === imgs.length - 1 && dx < 0)) pct *= 0.25;
          track.classList.add('no-transition');
          track.style.transform = 'translateX(' + (-base + pct) + '%)';
        }
      }
    }, { passive: false });
    hero.addEventListener('pointerup', function (e) {
      if (!_detailSwipe) return;
      var sw = _detailSwipe; _detailSwipe = null;
      if (sw.canceled) return;
      var dx = e.clientX - sw.startX;
      var imgs = _detailProduct ? [_detailProduct.image_url, _detailProduct.image_url2].filter(Boolean) : [];
      var newIdx = sw.idx;
      if (!sw.moved || Math.abs(dx) < 30) {
        detailSwipeUpdateTrack(sw.idx, true);
        if (!sw.moved && imgs.length > 0) openLightbox(imgs, (_detailProduct && _detailProduct.name) || '', sw.idx);
        return;
      }
      if (dx < -30 && sw.idx < imgs.length - 1) newIdx++;
      if (dx > 30 && sw.idx > 0)                newIdx--;
      detailSwipeUpdateTrack(newIdx, true);
    });

    hero.addEventListener('pointercancel', function () { _detailSwipe = null; });

    // Escape key + Tab focus trap — mirrors cart overlay pattern
    overlay.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') { closeDetailOverlay(); return; }
      if (e.key !== 'Tab') return;
      var focusable = overlay.querySelectorAll(
        'button:not([disabled]),input:not([disabled]),[tabindex="0"]'
      );
      if (!focusable.length) return;
      var first = focusable[0];
      var last  = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) { e.preventDefault(); last.focus(); }
      } else {
        if (document.activeElement === last)  { e.preventDefault(); first.focus(); }
      }
    });

    // Close on Android back gesture (popstate)
    window.addEventListener('popstate', function () {
      var detail = document.getElementById('cat-detail');
      if (detail && detail.classList.contains('open')) {
        var returnMode = _detailReturnMode;
        var marketAction = _marketDetailAction;
        _marketDetailAction = '';

        if (marketAction === 'keep-shopping') {
          closeDetailOverlay();
          return;
        }
        if (marketAction === 'checkout') {
          closeDetailOverlay();
          setTimeout(openCartDrawer, 0);
          return;
        }
        if (returnMode === 'market') {
          // Do not reveal the underlying vendor grid during the return navigation.
          window.location.replace(MARKET_RETURN_URL || '/search.html');
          return;
        }

        closeDetailOverlay();
        if (returnMode === 'cart') setTimeout(openCartDrawer, 0);
      }
    });

    document.getElementById('qs-catalog').appendChild(overlay);
  }

  function detailSwipeUpdateTrack(idx, animate) {
    var hero = document.getElementById('cat-detail-hero');
    if (!hero) return;
    var track = hero.querySelector('.cat-swipe-track');
    if (!track) return;
    if (!animate) track.classList.add('no-transition');
    track.style.transform = 'translateX(-' + (idx * 100) + '%)';
    if (!animate) { track.offsetHeight; track.classList.remove('no-transition'); }
    hero.querySelectorAll('.cat-swipe-dot').forEach(function (d, i) {
      d.className = 'cat-swipe-dot ' + (i === idx ? 'on' : 'off');
    });
    hero.dataset.swipeIdx = String(idx);
  }

  function updateDetailQtyUI() {
    var qtyVal = document.getElementById('cat-detail-qty-val');
    var minusBtn = document.getElementById('cat-dq-minus');
    var plusBtn  = document.getElementById('cat-dq-plus');
    if (qtyVal) qtyVal.textContent = String(_detailQty);
    var maxStock = _detailProduct && typeof _detailProduct.qty === 'number'
      ? _detailProduct.qty : 999;
    if (minusBtn) minusBtn.disabled = (_detailQty <= 1);
    if (plusBtn)  plusBtn.disabled  = (_detailQty >= maxStock);
    updateDetailAddBtnUI();
  }

  function updateDetailAddBtnUI() {
    if (!_detailProduct) return;
    var addBtn = document.getElementById('cat-detail-add-btn');
    if (!addBtn) return;
    var inCart = cart.has(_detailProduct.id);
    var selectedSubtotal = (Number(_detailProduct.price) || 0) * _detailQty;
    var checkoutTotal = cartTotal() + (inCart ? 0 : selectedSubtotal);
    addBtn.classList.toggle('in-cart', inCart);
    addBtn.textContent = 'Checkout' + (checkoutTotal > 0 ? ' · ' + fmt(checkoutTotal) : '');
    addBtn.setAttribute('aria-label', 'Checkout this store cart, total ' + fmt(checkoutTotal));
    var inStock = typeof _detailProduct.qty !== 'number' || _detailProduct.qty > 0;
    addBtn.disabled = !inStock;
  }

  function openDetailOverlay(product, returnMode) {
    buildDetailOverlay(); // idempotent
    _detailProduct = product;
    _detailReturnMode = returnMode || 'store';
    _detailQty = cart.has(product.id) ? (cart.get(product.id).qty || 1) : 1;

    var backBtn = document.getElementById('cat-detail-back');
    var contextEl = document.getElementById('cat-detail-context');

    if (backBtn) {
      if (_detailReturnMode === 'market') {
        backBtn.textContent = '← Marketplace';
        backBtn.setAttribute('aria-label', 'Back to Marketplace');
      } else if (_detailReturnMode === 'cart') {
        backBtn.textContent = '← Cart';
        backBtn.setAttribute('aria-label', 'Back to cart');
      } else {
        backBtn.textContent = '← Back to store';
        backBtn.setAttribute('aria-label', 'Back to store');
      }
    }

    if (contextEl) {
      contextEl.hidden = _detailReturnMode !== 'market';
      contextEl.textContent = _detailReturnMode === 'market' ? 'More from this store' : '';
    }
    var keepShoppingBtn = document.getElementById('cat-detail-keep-shopping');
    if (keepShoppingBtn) {
      keepShoppingBtn.hidden = _detailReturnMode !== 'market';
      keepShoppingBtn.title = 'Browse more products from this same store';
      keepShoppingBtn.setAttribute('aria-label', 'Keep shopping in this same store');
    }

    var hero = document.getElementById('cat-detail-hero');
    var images = [product.image_url, product.image_url2].filter(Boolean);

    // Build hero content
    hero.innerHTML = ''; // safe — no user data here, only img elements
    hero.dataset.swipeIdx = '0';

    if (images.length > 1) {
      // Swipe strip
      var track = document.createElement('div');
      track.className = 'cat-swipe-track';
      images.forEach(function (src, i) {
        var slide = document.createElement('div');
        slide.className = 'cat-swipe-slide';
        var img = document.createElement('img');
        img.src = safeImgSrc(src);
        img.alt = product.name || '';
        img.loading = i === 0 ? 'eager' : 'lazy';
        img.style.cssText = 'width:100%;height:100%;object-fit:cover;display:block;pointer-events:none;';
        slide.appendChild(img);
        track.appendChild(slide);
      });
      hero.appendChild(track);
      var dots = document.createElement('div');
      dots.className = 'cat-swipe-dots';
      dots.setAttribute('aria-hidden', 'true');
      images.forEach(function (_, i) {
        var d = document.createElement('span');
        d.className = 'cat-swipe-dot ' + (i === 0 ? 'on' : 'off');
        dots.appendChild(d);
      });
      hero.appendChild(dots);
    } else if (images.length === 1) {
      var singleImg = document.createElement('img');
      singleImg.id = 'cat-detail-hero-single';
      singleImg.src = safeImgSrc(images[0]);
      singleImg.alt = product.name || '';
      singleImg.loading = 'eager';
      singleImg.addEventListener('click', function () {
        openLightbox([images[0]], product.name || '');
      });
      hero.appendChild(singleImg);
    } else if (product.icon && product.icon.trim()) {
      var emojiDiv = document.createElement('div');
      emojiDiv.id = 'cat-detail-hero-emoji';
      emojiDiv.setAttribute('aria-hidden', 'true');
      emojiDiv.textContent = product.icon;
      hero.appendChild(emojiDiv);
    } else {
      var monoDiv = document.createElement('div');
      monoDiv.id = 'cat-detail-hero-emoji';
      monoDiv.setAttribute('aria-hidden', 'true');
      monoDiv.textContent = mono(product.name);
      monoDiv.style.fontSize = '48px';
      hero.appendChild(monoDiv);
    }

    // Populate info — textContent only
    var catEl   = document.getElementById('cat-detail-cat');
    var nameEl  = document.getElementById('cat-detail-name');
    var priceEl = document.getElementById('cat-detail-price');
    var stockEl = document.getElementById('cat-detail-stock');
    var descEl  = document.getElementById('cat-detail-desc');

    if (catEl)   catEl.textContent   = product.category || 'General';
    if (nameEl)  nameEl.textContent  = product.name || 'Product';
    if (priceEl) priceEl.textContent = fmt(product.price || 0);

    var qty = product.qty;
    if (typeof qty !== 'number') {
      stockEl.textContent = 'In stock'; stockEl.className = '';
    } else if (qty <= 0) {
      stockEl.textContent = 'Out of stock'; stockEl.className = 'oos';
    } else if (qty <= 3) {
      stockEl.textContent = 'Only ' + qty + ' left'; stockEl.className = 'low';
    } else {
      stockEl.textContent = qty + ' in stock'; stockEl.className = '';
    }
    stockEl.id = 'cat-detail-stock';

    // Description — show only if exists
    if (descEl) {
      if (product.description && product.description.trim()) {
        descEl.textContent = product.description;
        descEl.style.display = '';
      } else {
        descEl.textContent = '';
        descEl.style.display = 'none';
      }
    }

    // Qty controls
    updateDetailQtyUI();
    updateDetailAddBtnUI();

    // Scroll to top
    var scroll = document.getElementById('cat-detail-scroll');
    if (scroll) scroll.scrollTop = 0;

    // Open overlay.
    // Use replaceState if already open (customer switched products) so we
    // never accumulate more than one history entry per catalog session.
    // Use pushState on first open so Android back button closes the overlay.
    var overlay = document.getElementById('cat-detail');
    var alreadyOpen = overlay.classList.contains('open');
    if (!alreadyOpen) lockCatalogScroll();
    if (_detailReturnMode === 'market' && !alreadyOpen) {
      // The normal 320ms slide reveals the vendor grid beneath it on first paint.
      // For a marketplace handoff, cover the catalog synchronously, then restore
      // the regular transition so later in-store detail opens remain animated.
      overlay.style.transition = 'none';
      overlay.classList.add('open');
      overlay.setAttribute('aria-hidden', 'false');
      void overlay.offsetHeight; // commit the fully-open state before restoring motion
      window.requestAnimationFrame(function () {
        if (overlay.isConnected) overlay.style.transition = '';
      });
    } else {
      overlay.classList.add('open');
      overlay.setAttribute('aria-hidden', 'false');
    }
    if (alreadyOpen) {
      history.replaceState({ detailOpen: true }, '');
    } else {
      history.pushState({ detailOpen: true }, '');
    }

    // Focus back button for accessibility
    var backBtn = document.getElementById('cat-detail-back');
    if (backBtn) setTimeout(function () { backBtn.focus(); }, 320);
  }

  function closeDetailOverlay() {
    var overlay = document.getElementById('cat-detail');
    if (!overlay) return;
    var wasOpen = overlay.classList.contains('open');
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    _detailProduct = null;
    _detailQty = 1;
    _detailSwipe = null;
    _detailReturnMode = 'store';
    if (wasOpen) unlockCatalogScroll();
  }

  /* ── 8. RENDER CATEGORY CHIPS ───────────────────────────────────────── */

  var activeCategory = 'All';
  var allProducts    = [];
  var searchQuery    = '';

  function renderChips(categories) {
    var container = document.getElementById('cat-chips');
    if (!container) return;
    container.innerHTML = '';
    var cats = ['All'].concat(categories);
    cats.forEach(function (cat) {
      var chip = document.createElement('button');
      chip.className = 'cat-chip' + (cat === activeCategory ? ' active' : '');
      chip.type = 'button';
      chip.setAttribute('role', 'listitem');
      chip.setAttribute('aria-pressed', cat === activeCategory ? 'true' : 'false');
      chip.textContent = cat;
      chip.dataset.cat = cat;
      container.appendChild(chip);
    });
  }

  /* ── 9. FILTER PRODUCTS (client-side) ───────────────────────────────── */

  function filteredProducts() {
    var q = searchQuery.toLowerCase().trim();
    return allProducts.filter(function (p) {
      var catMatch = (activeCategory === 'All') || (p.category === activeCategory);
      if (!catMatch) return false;
      if (!q) return true;
      return (p.name || '').toLowerCase().indexOf(q) !== -1 ||
             (p.category || '').toLowerCase().indexOf(q) !== -1 ||
             (p.barcode || '').indexOf(q) !== -1;
    });
  }

  /* ── 10. BUILD PRODUCT CARD (DOM only, no innerHTML with user data) ─── */

  function buildCard(p, index) {
    var inStock = typeof p.qty !== 'number' || p.qty > 0;
    var lowStock = inStock && typeof p.qty === 'number' && p.qty <= 3 && p.qty > 0;
    var eagerPrimaryImage = typeof index === 'number' && index < 4;
    var images = [p.image_url, p.image_url2].filter(Boolean);

    var card = document.createElement('div');
    card.className = 'cat-card' + (!inStock ? ' oos' : '');
    card.setAttribute('role', 'listitem');
    card.dataset.id = p.id;

    /* ── Thumb ── */
    var thumb = document.createElement('div');
    thumb.className = 'cat-thumb';
    thumb.dataset.productId = p.id;

    if (images.length > 1) {
      // ── Dual images: swipeable strip ────────────────────────────────────
      // Replace plain thumb with a swipe-capable strip so images slide
      // horizontally. Info and description stay anchored — never move.
      thumb.className = 'cat-swipe-strip';
      thumb.dataset.productId = p.id;

      var track = document.createElement('div');
      track.className = 'cat-swipe-track';

      images.forEach(function (src, i) {
        var slide = document.createElement('div');
        slide.className = 'cat-swipe-slide';
        var img = document.createElement('img');
        img.loading = i === 0 && eagerPrimaryImage ? 'eager' : 'lazy';
        img.alt     = p.name || '';
        img.src     = safeImgSrc(src);
        slide.appendChild(img);
        track.appendChild(slide);
      });
      thumb.appendChild(track);

      // Dots
      var swipeDots = document.createElement('div');
      swipeDots.className = 'cat-swipe-dots';
      swipeDots.setAttribute('aria-hidden', 'true');
      images.forEach(function (_, i) {
        var d = document.createElement('span');
        d.className = 'cat-swipe-dot ' + (i === 0 ? 'on' : 'off');
        swipeDots.appendChild(d);
      });
      thumb.appendChild(swipeDots);

      // Swipe hint — shows once then fades
      var hint = document.createElement('div');
      hint.className = 'cat-swipe-hint';
      var hintSpan = document.createElement('span');
      hintSpan.textContent = 'swipe';
      hint.appendChild(hintSpan);
      thumb.appendChild(hint);

      // Store metadata for swipe handler and lightbox
      thumb.dataset.images    = JSON.stringify(images);
      thumb.dataset.swipeIdx  = '0';
      thumb.dataset.lightboxAlt = p.name || '';

    } else if (images.length === 1) {
      // Single image — tap opens lightbox
      var imgEl = document.createElement('img');
      imgEl.loading = eagerPrimaryImage ? 'eager' : 'lazy';
      imgEl.alt     = p.name || '';
      imgEl.src     = images[0];
      imgEl.dataset.imgIndex = '0';
      imgEl.dataset.productId = p.id;
      thumb.appendChild(imgEl);
      thumb.dataset.lightboxSrc  = images[0];
      thumb.dataset.lightboxAlt  = p.name || '';
      thumb.style.cursor = 'zoom-in';
      thumb.setAttribute('role', 'button');
      thumb.setAttribute('tabindex', '0');
      thumb.setAttribute('aria-label', 'View full image of ' + (p.name || 'product'));

    } else if (p.icon && p.icon.trim()) {
      var emojiSpan = document.createElement('span');
      emojiSpan.className = 'cat-emoji';
      emojiSpan.setAttribute('aria-hidden', 'true');
      emojiSpan.textContent = p.icon;
      thumb.appendChild(emojiSpan);
    } else {
      var monoSpan = document.createElement('span');
      monoSpan.className = 'cat-mono';
      monoSpan.setAttribute('aria-hidden', 'true');
      monoSpan.textContent = mono(p.name);
      thumb.appendChild(monoSpan);
    }

    // Stock badge
    if (!inStock) {
      var oosBadge = document.createElement('span');
      oosBadge.className = 'cat-badge cat-badge-oos';
      oosBadge.textContent = 'Out of stock';
      thumb.appendChild(oosBadge);
    } else if (lowStock) {
      var lowBadge = document.createElement('span');
      lowBadge.className = 'cat-badge cat-badge-low';
      lowBadge.textContent = 'Only ' + p.qty + ' left';
      thumb.appendChild(lowBadge);
    }

    card.appendChild(thumb);

    /* ── Info ── */
    var info = document.createElement('div');
    info.className = 'cat-info';
    var catLabel = document.createElement('div');
    catLabel.className = 'cat-cat';
    catLabel.textContent = p.category || 'General';
    var nameEl = document.createElement('div');
    nameEl.className = 'cat-name';
    nameEl.textContent = p.name || 'Product';
    var priceEl = document.createElement('div');
    priceEl.className = 'cat-price';
    priceEl.textContent = fmt(p.price || 0);
    info.appendChild(catLabel);
    info.appendChild(nameEl);
    info.appendChild(priceEl);
    // Stock count — show when qty is known and <= 10 (creates urgency, hides for large stock)
    if (typeof p.qty === 'number' && p.qty > 0 && p.qty <= 10) {
      var stockEl = document.createElement('div');
      stockEl.className = 'cat-stock';
      stockEl.textContent = p.qty + ' in stock';
      info.appendChild(stockEl);
    }
    card.appendChild(info);

    /* ── Description — 2-line preview + "See more" → detail page ──────────
     * Card height stays fixed. Description never expands inside the grid.
     * "See more" opens the full-screen product detail overlay.
     * textContent used throughout — no innerHTML with user data (XSS safe). */
    if (p.description && p.description.trim()) {
      var descPreview = document.createElement('p');
      descPreview.className = 'cat-desc-preview';
      descPreview.textContent = p.description; // 2-line clamp via CSS

      var seeMore = document.createElement('button');
      seeMore.className = 'cat-see-more';
      seeMore.type = 'button';
      seeMore.textContent = 'See more ›'; // › character
      seeMore.dataset.productId = p.id;
      seeMore.setAttribute('aria-label', 'See full details for ' + (p.name || 'product'));

      card.appendChild(descPreview);
      card.appendChild(seeMore);
    }

    /* ── Add to Cart button ── */
    if (inStock) {
      var addBtn = document.createElement('button');
      addBtn.className = 'cat-add-btn' + (cart.has(p.id) ? ' in-cart' : '');
      addBtn.type = 'button';
      addBtn.dataset.productId = p.id;
      addBtn.setAttribute('aria-label',
        (cart.has(p.id) ? 'Added to cart: ' : 'Add to cart: ') + (p.name || 'product'));
      var btnIcon = document.createElement('span');
      btnIcon.className = 'cat-btn-icon';
      btnIcon.setAttribute('aria-hidden', 'true');
      var btnText = document.createElement('span');
      btnText.textContent = cart.has(p.id) ? 'Added' : 'Add to Cart';
      addBtn.appendChild(btnIcon);
      addBtn.appendChild(btnText);
      card.appendChild(addBtn);
    } else {
      var oosBtn = document.createElement('div');
      oosBtn.className = 'cat-add-btn';
      oosBtn.setAttribute('disabled', '');
      oosBtn.setAttribute('aria-disabled', 'true');
      oosBtn.textContent = 'Out of stock';
      card.appendChild(oosBtn);
    }

    return card;
  }

  /* ── 11. RENDER PRODUCT GRID ─────────────────────────────────────────── */

  function renderGrid() {
    var grid  = document.getElementById('cat-grid');
    var empty = document.getElementById('cat-empty');
    var rb    = document.getElementById('cat-results-bar');
    if (!grid) return;

    var filtered = filteredProducts();
    grid.innerHTML = '';

    if (filtered.length === 0) {
      grid.style.display = 'none';
      if (empty) {
        // Dynamic message based on whether search or filter is active
        var et = empty.querySelector('.cat-state-title');
        var es = empty.querySelector('.cat-state-sub');
        var ec = empty.querySelector('.cat-empty-clear');
        var hasSearch = searchQuery && searchQuery.length > 0;
        var hasFilter = activeCategory && activeCategory !== 'All';

        if (et) et.textContent = hasSearch
          ? 'No results for \u201c' + searchQuery + '\u201d'
          : 'No products in ' + activeCategory;

        if (es) es.textContent = hasSearch
          ? 'Try different keywords or clear the search.'
          : 'Try a different category.';

        // Add clear button if not already there
        if (!ec && (hasSearch || hasFilter)) {
          var clearBtn = document.createElement('button');
          clearBtn.className = 'cat-empty-clear';
          clearBtn.type = 'button';
          clearBtn.textContent = 'Clear filters';
          clearBtn.style.cssText = [
            'margin-top:12px;padding:8px 20px;',
            'background:rgba(124,58,237,0.18);',
            'border:1px solid rgba(124,58,237,0.35);',
            'border-radius:100px;color:#b79fff;',
            'font-size:13px;font-weight:600;cursor:pointer;',
            '-webkit-tap-highlight-color:transparent;',
          ].join('');
          clearBtn.addEventListener('click', function () {
            searchQuery = '';
            activeCategory = 'All';
            var searchEl = document.getElementById('cat-search');
            if (searchEl) searchEl.value = '';
            var chipsEl = document.getElementById('cat-chips');
            if (chipsEl) chipsEl.querySelectorAll('.cat-chip').forEach(function (c) {
              var active = c.dataset.cat === 'All';
              c.classList.toggle('active', active);
              c.setAttribute('aria-pressed', active ? 'true' : 'false');
            });
            renderGrid();
          });
          empty.appendChild(clearBtn);
        } else if (ec && !hasSearch && !hasFilter) {
          ec.remove();
        }

        empty.classList.add('show');
      }
    } else {
      grid.style.display = '';
      if (empty) empty.classList.remove('show');
      filtered.forEach(function (p, index) {
        grid.appendChild(buildCard(p, index));
      });
    }

    if (rb) {
      rb.textContent = filtered.length + ' product' + (filtered.length !== 1 ? 's' : '');
    }
  }

  /* ── 12. CART UI ─────────────────────────────────────────────────────── */

  function refreshCartUI() {
    var count = cartCount();
    var total = cartTotal();

    // Cart bar
    var bar   = document.getElementById('cat-cart-bar');
    var badge = document.getElementById('cat-cart-badge');
    var prev  = document.getElementById('cat-cart-total-preview');
    if (bar) {
      if (count > 0) { bar.classList.add('visible'); }
      else           { bar.classList.remove('visible'); }
    }
    if (badge) badge.textContent = count;
    if (prev)  prev.textContent  = fmt(total);

    var marketSummary = document.getElementById('cat-market-cart-summary');
    var marketBtn = document.getElementById('cat-market-cart-btn');
    if (marketSummary) {
      marketSummary.textContent = 'Cart is for this store only · ' +
        count + ' item' + (count === 1 ? '' : 's') + ' · ' + fmt(total);
    }
    if (marketBtn) {
      marketBtn.disabled = count === 0;
      marketBtn.textContent = count ? 'Review & checkout · ' + fmt(total) : 'Cart is empty';
    }

    // Update add-to-cart buttons on grid
    var grid = document.getElementById('cat-grid');
    if (grid) {
      // Sync all add-to-cart buttons with current cart state
      grid.querySelectorAll('.cat-add-btn').forEach(function (btn) {
        var pid = btn.dataset.productId;
        if (!pid) return;
        var inCart = cart.has(pid);
        btn.classList.toggle('in-cart', inCart);
        var txt = btn.querySelector('span:not(.cat-btn-icon)');
        if (txt) txt.textContent = inCart ? 'Added' : 'Add to Cart';
      });
    }

    // Re-render drawer items if drawer is open
    var overlay = document.getElementById('cat-cart-overlay');
    if (overlay && overlay.classList.contains('open')) {
      renderCartItems();
    }

    // Sync detail overlay purchase controls if open
    if (_detailProduct) updateDetailAddBtnUI();
    var detailCheckout = document.getElementById('cat-detail-checkout');
    if (detailCheckout && MARKET_ORIGIN) {
      detailCheckout.disabled = count === 0;
      detailCheckout.textContent = count ? 'Checkout · ' + fmt(total) : 'Checkout';
    }
  }

  function buildCartRow(p, qty) {
    var maxStock = (typeof p.qty === 'number') ? p.qty : Infinity;
    var atMax = (qty >= maxStock);
    var row = document.createElement('div');
    row.className = 'cart-item';
    row.dataset.productId = p.id;

    var cthumb = document.createElement('div');
    cthumb.className = 'ci-thumb';
    if (p.image_url) {
      var cimg = document.createElement('img');
      cimg.src = safeImgSrc(p.image_url); cimg.alt = p.name || ''; cimg.loading = 'lazy';
      cthumb.appendChild(cimg);
    } else {
      var cm = document.createElement('span');
      cm.className = 'ci-thumb-mono';
      cm.setAttribute('aria-hidden', 'true');
      cm.textContent = mono(p.name);
      cthumb.appendChild(cm);
    }

    var cinfo = document.createElement('div');
    cinfo.className = 'ci-info';
    var cname = document.createElement('div');
    cname.className = 'ci-name';
    cname.textContent = p.name || 'Product';
    var cprice = document.createElement('div');
    cprice.className = 'ci-price';
    cprice.textContent = qty > 1
      ? fmt(p.price * qty) + ' (' + fmt(p.price) + ' each)'
      : fmt(p.price);
    cinfo.appendChild(cname);
    cinfo.appendChild(cprice);

    var detailsBtn = document.createElement('button');
    detailsBtn.className = 'ci-details';
    detailsBtn.type = 'button';
    detailsBtn.dataset.action = 'view-details';
    detailsBtn.dataset.productId = p.id;
    detailsBtn.textContent = 'View details';
    detailsBtn.setAttribute('aria-label', 'View details for ' + (p.name || 'product'));
    cinfo.appendChild(detailsBtn);

    if (atMax && maxStock !== Infinity) {
      var hint = document.createElement('div');
      hint.className = 'ci-stock-max';
      hint.textContent = 'Max stock reached';
      cinfo.appendChild(hint);
    }

    var ctrl = document.createElement('div');
    ctrl.className = 'ci-controls';

    var minusBtn = document.createElement('button');
    minusBtn.className = 'qty-btn'; minusBtn.type = 'button';
    minusBtn.dataset.action = 'qty-minus'; minusBtn.dataset.productId = p.id;
    minusBtn.setAttribute('aria-label', 'Decrease quantity'); minusBtn.textContent = '−';

    var qtyVal = document.createElement('span');
    qtyVal.className = 'qty-val'; qtyVal.setAttribute('aria-live', 'polite');
    qtyVal.textContent = qty;

    var plusBtn = document.createElement('button');
    plusBtn.className = 'qty-btn'; plusBtn.type = 'button';
    plusBtn.dataset.action = 'qty-plus'; plusBtn.dataset.productId = p.id;
    plusBtn.setAttribute('aria-label', 'Increase quantity'); plusBtn.textContent = '+';
    if (atMax) { plusBtn.disabled = true; plusBtn.setAttribute('aria-disabled', 'true'); }

    var removeBtn = document.createElement('button');
    removeBtn.className = 'ci-remove'; removeBtn.type = 'button';
    removeBtn.dataset.action = 'cart-remove'; removeBtn.dataset.productId = p.id;
    removeBtn.setAttribute('aria-label', 'Remove from cart'); removeBtn.textContent = '✕';

    ctrl.appendChild(minusBtn); ctrl.appendChild(qtyVal);
    ctrl.appendChild(plusBtn); ctrl.appendChild(removeBtn);
    row.appendChild(cthumb); row.appendChild(cinfo); row.appendChild(ctrl);
    return row;
  }

  function renderCartItems() {
    var container = document.getElementById('cat-cart-items');
    var totalEl   = document.getElementById('cat-total-amount');
    var chkBtn    = document.getElementById('cat-checkout-btn');
    if (!container) return;

    if (cart.size === 0) {
      container.innerHTML = '';
      var msg = document.createElement('div');
      msg.id = 'cat-cart-empty-msg';
      msg.textContent = 'Your cart is empty. Add some products!';
      container.appendChild(msg);
      if (chkBtn) chkBtn.disabled = true;
      if (totalEl) totalEl.textContent = fmt(0);
      return;
    }
    if (chkBtn) chkBtn.disabled = false;

    // Remove empty msg if present
    var emptyMsg = container.querySelector('#cat-cart-empty-msg');
    if (emptyMsg) emptyMsg.remove();

    // Remove rows for items no longer in cart
    container.querySelectorAll('.cart-item[data-product-id]').forEach(function (row) {
      if (!cart.has(row.dataset.productId)) row.remove();
    });

    // Update existing rows in-place, append new ones — preserves scroll & focus
    cart.forEach(function (entry) {
      var p   = entry.product;
      var qty = entry.qty;
      var maxStock = (typeof p.qty === 'number') ? p.qty : Infinity;
      var atMax = (qty >= maxStock);
      var existing = container.querySelector('.cart-item[data-product-id="' + p.id + '"]');
      if (existing) {
        var qv = existing.querySelector('.qty-val');
        if (qv) qv.textContent = qty;
        var cp = existing.querySelector('.ci-price');
        if (cp) cp.textContent = qty > 1
          ? fmt(p.price * qty) + ' (' + fmt(p.price) + ' each)'
          : fmt(p.price);
        var pb = existing.querySelector('[data-action="qty-plus"]');
        if (pb) { pb.disabled = atMax; pb.setAttribute('aria-disabled', atMax ? 'true' : 'false'); }
        var hint = existing.querySelector('.ci-stock-max');
        if (atMax && maxStock !== Infinity) {
          if (!hint) {
            var h = document.createElement('div');
            h.className = 'ci-stock-max'; h.textContent = 'Max stock reached';
            var ci = existing.querySelector('.ci-info');
            if (ci) ci.appendChild(h);
          }
        } else if (hint) { hint.remove(); }
      } else {
        container.appendChild(buildCartRow(p, qty));
      }
    });

    if (totalEl) totalEl.textContent = fmt(cartTotal());
  }

    /* ── 13. OPEN / CLOSE CART DRAWER ───────────────────────────────────── */

  var _lastFocusBeforeDrawer = null;

  function openCartDrawer() {
    var overlay = document.getElementById('cat-cart-overlay');
    if (!overlay || overlay.classList.contains('open')) return;
    _lastFocusBeforeDrawer = document.activeElement;
    renderCartItems();
    lockCatalogScroll();
    overlay.classList.add('open');
    overlay.setAttribute('aria-hidden', 'false');
    // Focus first interactive element
    var close = document.getElementById('cat-cart-close');
    if (close) setTimeout(function () { close.focus(); }, 310);
  }

  function closeCartDrawer(restoreFocus) {
    var overlay = document.getElementById('cat-cart-overlay');
    if (!overlay) return;
    var wasOpen = overlay.classList.contains('open');
    overlay.classList.remove('open');
    overlay.setAttribute('aria-hidden', 'true');
    if (wasOpen) unlockCatalogScroll();

    if (restoreFocus !== false && _lastFocusBeforeDrawer && _lastFocusBeforeDrawer.focus) {
      setTimeout(function () { _lastFocusBeforeDrawer.focus(); }, 50);
    }
  }

  /* ── 14. WHATSAPP CHECKOUT ───────────────────────────────────────────── */

  // Strip WhatsApp markdown chars from text so product/store names with
  // *, _, ~, or ` don't accidentally render as bold/italic/strikethrough/code.
  function stripWaMd(text) {
    return String(text || '').replace(/[*_~`]/g, '');
  }

  function buildWhatsAppMessage(storeName) {
    var lines = ['\uD83D\uDED2 New order from *' + stripWaMd(storeName || 'your catalog') + '*:\n'];
    cart.forEach(function (entry) {
      var p    = entry.product;
      var line = '\u2022 ' + entry.qty + '\u00D7 ' + stripWaMd(p.name || 'Product')
               + ' \u2014 ' + fmt(p.price * entry.qty);
      if (entry.qty > 1) line += ' (' + fmt(p.price) + ' each)';
      lines.push(line);
    });
    lines.push('');
    lines.push('*Total: ' + fmt(cartTotal()) + '*');
    lines.push('\nPlease confirm availability. Thank you! \u{1F64F}');
    return lines.join('\n');
  }

  function doCheckout(storeName) {
    if (cart.size === 0) return;
    var msg  = buildWhatsAppMessage(storeName);
    var href = SELLER_PHONE
      ? 'https://wa.me/' + SELLER_PHONE + '?text=' + encodeURIComponent(msg)
      : 'https://wa.me/?text='                      + encodeURIComponent(msg);
    window.open(href, '_blank', 'noopener,noreferrer');
  }

  /* ── 15. LIGHTBOX ────────────────────────────────────────────────────── */

  var _lbImages = [];
  var _lbIdx    = 0;

  function lbShow(idx) {
    var lbimg   = document.getElementById('cat-lb-img');
    var ctr     = document.getElementById('cat-lb-counter');
    var prevBtn = document.getElementById('cat-lb-prev');
    var nextBtn = document.getElementById('cat-lb-next');
    if (!lbimg) return;
    _lbIdx = idx;
    lbimg.src = _lbImages[idx];
    if (ctr)     ctr.textContent = (idx + 1) + ' / ' + _lbImages.length;
    if (prevBtn) prevBtn.disabled = (idx === 0);
    if (nextBtn) nextBtn.disabled = (idx === _lbImages.length - 1);
  }

  function openLightbox(images, alt, startIdx) {
    var lb    = document.getElementById('cat-lightbox');
    var lbimg = document.getElementById('cat-lb-img');
    if (!lb || !lbimg) return;
    _lbImages = Array.isArray(images) ? images : [images];
    _lbIdx    = startIdx || 0;
    lbimg.alt = alt || '';
    lb.classList.toggle('multi', _lbImages.length > 1);
    if (!lb.classList.contains('open')) lockCatalogScroll();
    lb.classList.add('open');
    lb.setAttribute('aria-hidden', 'false');
    lbShow(_lbIdx);
    var close = document.getElementById('cat-lb-close');
    if (close) setTimeout(function () { close.focus(); }, 50);
  }

  function closeLightbox() {
    var lb = document.getElementById('cat-lightbox');
    var wasOpen = !!(lb && lb.classList.contains('open'));
    if (lb) { lb.classList.remove('open', 'multi'); lb.setAttribute('aria-hidden', 'true'); }
    if (wasOpen) unlockCatalogScroll();
    var lbimg = document.getElementById('cat-lb-img');
    if (lbimg) { lbimg.src = ''; lbimg.alt = ''; }
    _lbImages = [];
  }

  /* ── 16. EVENT DELEGATION ────────────────────────────────────────────── */
  // Single listener on each container — not per-card. Prevents memory leaks.

  function attachEvents(storeName) {
    /* ── Grid: add-to-cart, thumb tap, swipe, keyboard ── */
    var grid = document.getElementById('cat-grid');
    if (grid) {

      // ── Swipe gesture handler ──────────────────────────────────────────
      // Uses pointer events (works for both touch and mouse).
      // Attached to grid via delegation — one listener, zero per-card cost.
      var _swipe = null; // active swipe state

      function swipeUpdateTrack(strip, idx, animate) {
        var track = strip.querySelector('.cat-swipe-track');
        if (!track) return;
        if (!animate) track.classList.add('no-transition');
        track.style.transform = 'translateX(-' + (idx * 100) + '%)';
        if (!animate) { track.offsetHeight; track.classList.remove('no-transition'); }
        // Update dots
        strip.querySelectorAll('.cat-swipe-dot').forEach(function (d, i) {
          d.className = 'cat-swipe-dot ' + (i === idx ? 'on' : 'off');
        });
        strip.dataset.swipeIdx = String(idx);
      }

      grid.addEventListener('pointerdown', function (e) {
        var strip = e.target.closest('.cat-swipe-strip');
        if (!strip) return;
        var imgs;
        try { imgs = JSON.parse(strip.dataset.images || '[]'); } catch (_) { return; }
        if (imgs.length < 2) return;
        _swipe = {
          strip:   strip,
          images:  imgs,
          startX:  e.clientX,
          startY:  e.clientY,
          idx:     parseInt(strip.dataset.swipeIdx || '0', 10),
          moved:   false,
          canceled: false
        };
        strip.setPointerCapture(e.pointerId);
      });

      grid.addEventListener('pointermove', function (e) {
        if (!_swipe || _swipe.canceled) return;
        var dx = e.clientX - _swipe.startX;
        var dy = e.clientY - _swipe.startY;
        // If more vertical than horizontal — cancel swipe, let page scroll
        if (!_swipe.moved && Math.abs(dy) > Math.abs(dx) + 4) {
          _swipe.canceled = true;
          return;
        }
        if (Math.abs(dx) > 6) {
          _swipe.moved = true;
          e.preventDefault();
          var track = _swipe.strip.querySelector('.cat-swipe-track');
          if (track) {
            var base = _swipe.idx * 100;
            // Rubber-band at edges
            var pct = (dx / _swipe.strip.offsetWidth) * 100;
            if ((_swipe.idx === 0 && dx > 0) || (_swipe.idx === _swipe.images.length - 1 && dx < 0)) {
              pct = pct * 0.25; // resistance
            }
            track.classList.add('no-transition');
            track.style.transform = 'translateX(' + (-base + pct) + '%)';
          }
        }
      }, { passive: false });
      grid.addEventListener('pointerup', function (e) {
        if (!_swipe) return;
        var swipe = _swipe;
        _swipe = null;
        if (swipe.canceled) return;

        var dx = e.clientX - swipe.startX;

        if (!swipe.moved || Math.abs(dx) < 30) {
          // Tap — snap back and open lightbox
          swipeUpdateTrack(swipe.strip, swipe.idx, true);
          if (!swipe.moved) {
            openLightbox(swipe.images, swipe.strip.dataset.lightboxAlt || '', swipe.idx);
          }
          return;
        }

        // Commit swipe
        var newIdx = swipe.idx;
        if (dx < -30 && swipe.idx < swipe.images.length - 1) newIdx++;
        if (dx >  30 && swipe.idx > 0)                        newIdx--;
        swipeUpdateTrack(swipe.strip, newIdx, true);
      });

      grid.addEventListener('pointercancel', function () { _swipe = null; });

      // ── Click handler ──────────────────────────────────────────────────
      grid.addEventListener('click', function (e) {
        var target = e.target;

        // Add to cart
        var addBtn = target.closest('.cat-add-btn');
        if (addBtn && !addBtn.disabled && !addBtn.hasAttribute('disabled')) {
          var pid = addBtn.dataset.productId;
          if (cart.has(pid)) {
            cartRemove(pid);
          } else {
            var product = allProducts.find(function (p) { return p.id === pid; });
            if (product) cartAdd(product);
          }
          return;
        }

        // Single image thumb tap — lightbox
        var singleThumb = target.closest('.cat-thumb[data-lightbox-src]');
        if (singleThumb) {
          openLightbox([singleThumb.dataset.lightboxSrc], singleThumb.dataset.lightboxAlt);
          return;
        }

        // "See more" button — opens product detail overlay
        var seeMoreBtn = target.closest('.cat-see-more');
        if (seeMoreBtn) {
          e.stopPropagation();
          var pid = seeMoreBtn.dataset.productId;
          var product = allProducts.find(function (p) { return p.id === pid; });
          if (product) openDetailOverlay(product, 'store');
          return;
        }

        // Tap anywhere on card (name, price, info area) — opens product detail
        var card = target.closest('.cat-card');
        if (card) {
          var pid = card.dataset.id;
          var product = allProducts.find(function (p) { return p.id === pid; });
          if (product) openDetailOverlay(product, 'store');
        }
      });

      grid.addEventListener('keydown', function (e) {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        var thumb = e.target.closest('.cat-thumb[data-lightbox-src]');
        if (thumb) { e.preventDefault(); openLightbox([thumb.dataset.lightboxSrc], thumb.dataset.lightboxAlt); }
      });
    }

    /* ── Category chips ── */
    var chips = document.getElementById('cat-chips');
    if (chips) {
      chips.addEventListener('click', function (e) {
        var chip = e.target.closest('.cat-chip');
        if (!chip) return;
        activeCategory = chip.dataset.cat || 'All';
        chips.querySelectorAll('.cat-chip').forEach(function (c) {
          var active = c.dataset.cat === activeCategory;
          c.classList.toggle('active', active);
          c.setAttribute('aria-pressed', active ? 'true' : 'false');
        });
        renderGrid();
        // Scroll to top so customer sees results from the beginning
        window.scrollTo({ top: 0, behavior: 'smooth' });
      });
    }

    /* ── Search ── */
    var search = document.getElementById('cat-search');
    if (search) {
      var searchTimer;
      search.addEventListener('input', function () {
        var val = (search.value || '').trim();
        // Instant clear — don't wait for debounce when field is emptied
        if (!val) {
          clearTimeout(searchTimer);
          searchQuery = '';
          renderGrid();
          return;
        }
        clearTimeout(searchTimer);
        searchTimer = setTimeout(function () {
          searchQuery = val;
          renderGrid();
        }, 280);
      });
    }

    /* ── Cart bar ── */
    var bar = document.getElementById('cat-cart-bar');
    if (bar) {
      bar.addEventListener('click', openCartDrawer);
      bar.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openCartDrawer(); }
      });
    }

    /* ── Cart drawer ── */
    var overlay = document.getElementById('cat-cart-overlay');
    if (overlay) {
      // Close on backdrop click
      overlay.addEventListener('click', function (e) {
        if (e.target === overlay) closeCartDrawer();
      });
      // Focus trap + Escape
      overlay.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') { closeCartDrawer(); return; }
        if (e.key !== 'Tab') return;
        var focusable = overlay.querySelectorAll(
          'button:not([disabled]),input:not([disabled]),[tabindex="0"]'
        );
        if (!focusable.length) return;
        var first = focusable[0];
        var last  = focusable[focusable.length - 1];
        if (e.shiftKey) {
          if (document.activeElement === first) { e.preventDefault(); last.focus(); }
        } else {
          if (document.activeElement === last) { e.preventDefault(); first.focus(); }
        }
      });
      // Cart close button
      var dc = document.getElementById('cat-cart-close');
      if (dc) dc.addEventListener('click', closeCartDrawer);

      // Checkout button
      var chk = document.getElementById('cat-checkout-btn');
      if (chk) chk.addEventListener('click', function () { doCheckout(storeName); });

      // Cart item controls (delegated)
      var cartItems = document.getElementById('cat-cart-items');
      if (cartItems) {
        cartItems.addEventListener('click', function (e) {
          var btn = e.target.closest('[data-action]');
          if (!btn) return;
          var action = btn.dataset.action;
          var pid    = btn.dataset.productId;
          if (!pid) return;
          if (action === 'qty-minus') {
            var entry = cart.get(pid);
            // cartSetQty → refreshCartUI → renderCartItems (if drawer open). No extra calls needed.
            if (entry) cartSetQty(pid, entry.qty - 1);
          } else if (action === 'qty-plus') {
            var entry2 = cart.get(pid);
            if (entry2) {
              var maxQty = (typeof entry2.product.qty === 'number') ? entry2.product.qty : Infinity;
              if (entry2.qty < maxQty) cartSetQty(pid, entry2.qty + 1);
            }
          } else if (action === 'cart-remove') {
            // cartRemove → refreshCartUI → renderCartItems (if drawer open).
            cartRemove(pid);
          } else if (action === 'view-details') {
            var detailEntry = cart.get(pid);
            if (detailEntry && detailEntry.product) {
              openDetailOverlay(detailEntry.product, 'cart');
              closeCartDrawer(false);
            }
          }
        });
      }
    }

    /* ── Lightbox ── */
    var lb = document.getElementById('cat-lightbox');
    if (lb) {
      lb.addEventListener('click', function (e) {
        if (e.target === lb || e.target.id === 'cat-lb-close') closeLightbox();
      });
      lb.addEventListener('keydown', function (e) {
        if (e.key === 'Escape') closeLightbox();
        if (e.key === 'ArrowLeft'  && _lbIdx > 0) lbShow(_lbIdx - 1);
        if (e.key === 'ArrowRight' && _lbIdx < _lbImages.length - 1) lbShow(_lbIdx + 1);
      });
    }
    var lbprevEl = document.getElementById('cat-lb-prev');
    if (lbprevEl) lbprevEl.addEventListener('click', function () { if (_lbIdx > 0) lbShow(_lbIdx - 1); });
    var lbnextEl = document.getElementById('cat-lb-next');
    if (lbnextEl) lbnextEl.addEventListener('click', function () { if (_lbIdx < _lbImages.length - 1) lbShow(_lbIdx + 1); });

    /* ── Compact bar reveal on scroll ───────────────────────────────────────
     * Watches the hero scrolling off the top of the viewport.
     * IntersectionObserver is the correct tool — fires only when the hero
     * crosses the viewport boundary, zero scroll event overhead. ── */
    var _heroEl = document.getElementById('cat-hero');
    var _hdrEl  = document.getElementById('cat-hdr');
    if (_heroEl && _hdrEl) {
      var _io = new IntersectionObserver(
        function (entries) {
          // isIntersecting=false → hero has scrolled off top → show compact
          _hdrEl.classList.toggle('scrolled', !entries[0].isIntersecting);
        },
        { threshold: 0, rootMargin: '0px 0px 0px 0px' }
      );
      _io.observe(_heroEl);
    }
  }

  /* ── 17. MAIN BOOTSTRAP ──────────────────────────────────────────────── */

  var _catalogInitDone = false;
  async function initCatalog() {
    if (_catalogInitDone) return;
    _catalogInitDone = true;
    // Inject styles and build DOM shell immediately — no flash
    injectCSS();
    document.body.classList.add('qs-cat');
    if (MARKET_ORIGIN) document.body.classList.add('qs-market-origin');
    buildShell();

    // Wait for Supabase — up to 20s to handle slow Nigerian 4G connections
    // where the CDN JS (~200KB) can take 10-30s to fully load.
    var client = await waitForClient(20000);
    if (!client) {
      // navigator.onLine is only a browser connectivity hint; it cannot prove
      // that the device has no working network. The Supabase client may also be
      // delayed by a CDN failure even while other sites remain reachable.
      showError('Storefront could not connect to its data service. Check your connection and try again.');
      return;
    }

    // ── Store resolution + data fetch ──────────────────────────────────────
    // Fast path: qs_get_store RPC — 1 round trip, resolves slug/UUID and
    // returns profile + products together.
    // Fallback: resolveStore → fetchProfile + fetchProducts — original path,
    // runs if the RPC is not yet deployed or returns an error.

    var seq = ++_navSeq;
    var storeId;
    var profile;
    var _productsPayload;
    var _rpcDone = false;
    // Keep public_slug and legacy slug snapshots in separate namespaces: the
    // same text can legitimately exist in both identity systems.
    var _catalogCacheInput = (IS_PUBLIC_SLUG ? 'public:' : '') + (STORE_ID || TOKEN);
    var _cachedCatalog = readCatalogCache(_catalogCacheInput);
    var _catalogBootstrap = !_cachedCatalog;
    var _profileCheckedAt = _cachedCatalog
      ? Number(_cachedCatalog.profileCheckedAt || _cachedCatalog.savedAt)
      : Date.now();

    function discardCachedCatalogForBootstrap() {
      _cachedCatalog = null;
      _catalogBootstrap = true;
      storeId = null;
      profile = null;
      _productsPayload = null;
      _rpcDone = false;
    }

    // Slug caches are not identity proofs. A vendor rename clears their slug;
    // that old slug can subsequently be claimed by another vendor. Revalidate
    // the requested slug against the public profile projection before showing
    // any cached products. This is a one-row lookup, not a catalogue fetch.
    if (_cachedCatalog && STORE_ID && !_uuidPattern.test(STORE_ID) && navigator.onLine !== false) {
      try {
        // One bounded lookup proves current slug ownership and refreshes the
        // complete public profile/entitlement state. This replaces the old
        // owner-ID request followed by a second stale-profile request.
        var _slugProfileLookup = await fetchCatalogSlugProfile(client, STORE_ID, 5000, CATALOG_IDENTITY_COLUMN);
        if (seq !== _navSeq) return;
        var _slugOwnerState = classifyCachedCatalogSlugOwner(_cachedCatalog.storeId, _slugProfileLookup);
        // Only a positive identity result can permanently invalidate this
        // slug-keyed snapshot. Network/timeout failures discard it for this
        // online load, but preserve it for a later genuinely offline visit.
        invalidateCatalogCacheForSlugOwner(_catalogCacheInput, _slugOwnerState);
        if (_slugOwnerState === 'missing') {
          discardCachedCatalogForBootstrap();
          showError('This catalog link is invalid or has expired. Please ask the seller for a new link.');
          return;
        }
        if (_slugOwnerState === 'mismatch' || _slugOwnerState === 'unavailable') {
          // Do not show another vendor's old cached catalogue, or trust an
          // unverified slug cache while the browser reports an online session.
          // Continue through the normal authoritative slug/RPC resolution path.
          discardCachedCatalogForBootstrap();
        } else {
          _cachedCatalog.profile = _slugProfileLookup.data;
          _cachedCatalog.profileCheckedAt = Date.now();
          _cachedCatalog.isStale = false;
          _profileCheckedAt = _cachedCatalog.profileCheckedAt;
        }
      } catch (_) {
        // A timeout/online lookup failure must not authorize a stale slug cache.
        discardCachedCatalogForBootstrap();
      }
    }

    if (_cachedCatalog) {
      storeId = _cachedCatalog.storeId;
      profile = _cachedCatalog.profile;
      _productsPayload = _cachedCatalog.products;
      _rpcDone = true;

      // After a long gap, revalidate store identity and entitlement before
      // rendering the cached catalogue. If offline, retain the local snapshot;
      // if online validation fails, fall back to the authoritative full RPC.
      if (_cachedCatalog.isStale && navigator.onLine !== false) {
        try {
          var _freshProfile = await fetchCatalogProfile(client, storeId);
          if (seq !== _navSeq) return;
          if (!_freshProfile.error) {
            if (!_freshProfile.data) {
              showError('This catalog link is invalid or has expired.');
              return;
            }
            profile = _freshProfile.data;
            _profileCheckedAt = Date.now();
          } else if (navigator.onLine !== false) {
            _cachedCatalog = null;
            _catalogBootstrap = true;
            storeId = null;
            profile = null;
            _productsPayload = null;
            _rpcDone = false;
          }
        } catch (_) {
          if (navigator.onLine !== false) {
            _cachedCatalog = null;
            _catalogBootstrap = true;
            storeId = null;
            profile = null;
            _productsPayload = null;
            _rpcDone = false;
          }
        }
      }
    }

    if (!_rpcDone && STORE_ID && _validStoreId) {
      try {
        var _rpc = IS_PUBLIC_SLUG
          ? await client.rpc('qs_get_public_store', { p_public_slug: STORE_ID })
          : await client.rpc('qs_get_store', { p_slug_or_id: STORE_ID });
        if (seq !== _navSeq) return;
        if (!_rpc.error && _rpc.data) {
          if (_rpc.data.length === 0) {
            showError('This catalog link is invalid or has expired.');
            return;
          }
          var _row        = _rpc.data[0];
          storeId         = _row.id;
          profile         = _row;
          _productsPayload = Array.isArray(_row.products) ? _row.products : [];
          _rpcDone        = true;
        }
      } catch (_rpcErr) {
        console.warn('[Catalog] qs_get_store unavailable, falling back:', _rpcErr);
      }
    }

    if (!_rpcDone) {
      storeId = await resolveStore(client);
      if (seq !== _navSeq) return;
      if (!storeId) {
        showError('This catalog link is invalid or has expired.');
        return;
      }
    }

    scopeCartToStore(storeId);

    // ── Referral growth loop ────────────────────────────────────────────────
    var _brandingLink = document.getElementById('cat-branding-link');
    if (_brandingLink) {
      _brandingLink.href = window.location.origin + '/?ref=' + encodeURIComponent(storeId);
    }
    // ── End referral growth loop ────────────────────────────────────────────

    // Fetch profile + products (fallback path only).
    async function fetchProducts() {
      var vr = await client
        .from('public_catalog_products')
        .select('*')
        .eq('user_id', storeId)
        .order('name', { ascending: true });
      // The public view is the intentional anonymous access boundary.
      // Never fall back to the protected base products table on a public page.
      return vr;
    }

    async function fetchProfile() {
      if (_resolvedProfile) {
        var cached = { data: _resolvedProfile, error: null };
        _resolvedProfile = null;
        return cached;
      }
      var vr = await client
        .from('public_catalog_profiles')
        .select('*')
        .eq('id', storeId)
        .maybeSingle();
      if (!vr.error) return vr;
      console.warn('[Catalog] Profile view missing, falling back to profiles table:', vr.error.message);
      return client
        .from('profiles')
               .select('id, name, business_name, tagline, is_active, is_founder, subscription_expires, location, delivery_available')
        .eq('id', storeId)
        .maybeSingle();
    }

    // Phone lookup is optional storefront enhancement, never a render dependency.
    // Start it in parallel, then let it populate the WhatsApp destination whenever
    // it completes. An authenticated session may need token refresh before this RPC;
    // the product catalogue must not wait for that unrelated request.
    var _phoneFetchPromise = (SELLER_PHONE || !storeId) ? null
      : client.rpc('get_vendor_phone', { store_id: storeId });
    if (_phoneFetchPromise && typeof _phoneFetchPromise.then === 'function') {
      Promise.resolve(_phoneFetchPromise).then(function (_phoneRes) {
        var _rpcPhone = (_phoneRes && _phoneRes.data)
          ? String(_phoneRes.data).replace(/\D/g, '').slice(0, 15) : '';
        if (/^\d{7,15}$/.test(_rpcPhone)) SELLER_PHONE = _rpcPhone;
      }).catch(function () { /* non-fatal — checkout falls back gracefully */ });
    }

    if (!_rpcDone) {
      var profileResult, productsResult;
      try {
        var results = await Promise.all([ fetchProfile(), fetchProducts() ]);
        if (seq !== _navSeq) return;
        profileResult  = results[0];
        productsResult = results[1];

    } catch (e) {
      showError('Failed to load catalog data. Please try again.');
      return;
    }

      if (productsResult.error) {
        var errMsg = (productsResult.error && productsResult.error.message) || String(productsResult.error);
        console.error('[Catalog] Products fetch error:', productsResult.error);
        showError('Could not load products. (' + errMsg + ')');
        return;
      }

      profile          = profileResult.data;
      _productsPayload = productsResult.data || [];
    }

    // ── From here: profile and _productsPayload are set by both paths ───────
    if (_catalogBootstrap) _profileCheckedAt = Date.now();

    // ── SECURITY GATE ────────────────────────────────────────────────────────
    // Apply the same effective entitlement rule as the server fast path.
    // Founders remain eligible; a non-founder with an expired subscription is
    // gated even if a legacy is_active flag was not cleared yet.
    var _expiresAt = (profile && profile.subscription_expires)
      ? Date.parse(profile.subscription_expires)
      : NaN;
    var _isExpired = Number.isFinite(_expiresAt) && _expiresAt < Date.now();
    var _isGated = !profile
      || profile.is_active === false
      || (profile.is_founder !== true && _isExpired);

    var _rawName = (profile && (profile.business_name || profile.name)) || '';

    var storeName;
    if (_rawName) {
      storeName = _rawName.trim();
    } else {
      storeName = 'Our Store';
    }

    // ── Page title and meta description ─────────────────────────────────────
    // Makes browser tabs readable and WhatsApp/social link previews meaningful.
    document.title = storeName;
    var _metaDesc = document.querySelector('meta[name="description"]');
    if (!_metaDesc) {
      _metaDesc = document.createElement('meta');
      _metaDesc.name = 'description';
      document.head.appendChild(_metaDesc);
    }
    var _tagline = (profile && profile.tagline && profile.tagline.trim()) || '';
    _metaDesc.content = (_tagline
      ? _tagline + ' · Shop ' + storeName + ' directly.'
      : 'Browse ' + storeName + '\'s products and order directly via WhatsApp.').slice(0, 180);

    // Update header
    var sname = document.getElementById('cat-store-name');
    if (sname) sname.textContent = storeName;

    var ssub = document.getElementById('cat-store-sub');
    if (ssub) ssub.textContent = 'WhatsApp orders';

    var avatar = document.getElementById('cat-avatar');
    var avatarSm = document.getElementById('cat-avatar-sm');
    var banner = document.getElementById('cat-hdr-banner');

    function _setAvatar(el, src, name, isSmall) {
      if (!el) return;
      if (src) {
        var img = document.createElement('img');
        img.src = src;
        img.alt = name;
        el.innerHTML = '';
        el.appendChild(img);
      } else {
        el.textContent = mono(_rawName || name);
      }
    }

    if (profile && profile.avatar_url) {
      var _src = safeImgSrc(profile.avatar_url);
      _setAvatar(avatar, _src, storeName, false);
      _setAvatar(avatarSm, _src, storeName, true);
      [avatar, avatarSm].forEach(function (el) {
        var _img = el.querySelector('img');
        if (_img) _img.style.objectFit = 'contain';
      });
      if (banner) {
        banner.style.backgroundImage = 'url(' + _src + ')';
        banner.classList.remove('no-image');
      }
    } else {
      _setAvatar(avatar, null, storeName, false);
      _setAvatar(avatarSm, null, storeName, true);
    }

    var nameSm = document.getElementById('cat-name-sm');
    if (nameSm) nameSm.textContent = storeName;

    var taglineDiv = document.getElementById('cat-tagline');
    if (taglineDiv) {
      var tagline = profile && profile.tagline && profile.tagline.trim();
      if (tagline) {
        taglineDiv.textContent = tagline;
        taglineDiv.classList.add('visible');
      }
    }

    // Render location + delivery badge
    var slocEl = document.getElementById('cat-store-location');
    if (slocEl) {
      var _loc = profile && profile.location && profile.location.trim();
      var _delivery = profile && profile.delivery_available;
      var _hasContent = false;
      if (_loc) {
        var _sep = document.createElement('span');
        _sep.textContent = '·';
        _sep.style.cssText = 'color:rgba(240,240,246,0.2);font-size:11px;';
        slocEl.appendChild(_sep);
        var _locSpan = document.createElement('span');
        _locSpan.className = 'cat-loc-text';
        _locSpan.textContent = '📍 ' + _loc;
        slocEl.appendChild(_locSpan);
        _hasContent = true;
      }
      if (typeof _delivery === 'boolean') {
        var _badge = document.createElement('span');
        _badge.className = _delivery ? 'cat-delivery-badge cat-delivery-yes' : 'cat-delivery-badge cat-delivery-no';
        _badge.textContent = _delivery ? '🚚 Delivers' : '🏪 Pickup only';
        slocEl.appendChild(_badge);
        _hasContent = true;
      }
      if (_hasContent) slocEl.className = 'cat-store-location-line';
    }

    // SOFT GATE: header identity is now rendered — apply gate if inactive
    if (_isGated) {
      showSoftGate(storeName, SELLER_PHONE);
      return; // stop — do not render products or attach cart events
    }

    // Hide skeletons, show grid area
    var skels = document.getElementById('cat-skeletons');
    if (skels) skels.style.display = 'none';

    // Load product data. A cache hit is used for immediate rendering;
    // the incremental freshness check below is authoritative once complete.
    allProducts = Array.isArray(_productsPayload) ? _productsPayload : [];
    _restoreCart(allProducts);

    // A cache hit is not itself a successful freshness check. Do not refresh
    // its age here; the incremental probe below advances it only on success.
    if (!_cachedCatalog) {
      writeCatalogCache(_catalogCacheInput, storeId, profile, allProducts, [], _profileCheckedAt);
    }

    var _ssub = document.getElementById('cat-store-sub');
    if (_ssub) {
      _ssub.textContent = allProducts.length + ' product' + (allProducts.length !== 1 ? 's' : '') +
        (MARKET_ORIGIN ? ' · this store only · WhatsApp checkout' : ' · WhatsApp orders');
    }

    // Build category list (unique, sorted)
    var catSet = {};
    allProducts.forEach(function (p) { if (p.category) catSet[p.category] = true; });
    var categories = Object.keys(catSet).sort();

    // Render chips + grid
    renderChips(categories);
    renderGrid();

    // Attach all events (single pass)
    attachEvents(storeName);

    // ── Deep link: auto-open product detail if ?pid= is present ──
    // Marketplace handoff adds the selected product to this vendor's
    // store-scoped cart before showing details, so the buyer can review it,
    // add more products from this same store, or check out once.
    (function () {
      var _pidParam = MARKET_HANDOFF_PID;
      if (!_pidParam) return;
      var _target = allProducts.find(function (p) { return p.id === _pidParam; });
      if (_target) {
        if (MARKET_ORIGIN && (typeof _target.qty !== 'number' || _target.qty > 0)) {
          cartAdd(_target); // idempotent: does not duplicate an existing cart line
        }
        // Open synchronously in this task; avoid a visible flash of the vendor grid.
        openDetailOverlay(_target, MARKET_ORIGIN ? 'market' : 'store');
      }
    })();

    // ── Background freshness check ───────────────────────────────────────
    // Every full page entry probes the compact product metadata, even when the
    // snapshot was checked moments ago. A vendor may have edited stock since
    // that check. Cached cards still render immediately; only changed product
    // rows are fetched, never the full catalogue, when the fingerprint differs.
    refreshCatalogIncrementallyWithRetry(client, storeId, _catalogCacheInput,
      _cachedCatalog ? _cachedCatalog.meta : [], profile, storeName,
      _catalogBootstrap, _profileCheckedAt);

    // ── Realtime subscription — live inventory updates ──
    // Realtime is an optional fast path. Apply the changed row directly when
    // available; only fall back to a single-product fetch when incomplete.
    try {
      var realtimeChannel = client
        .channel('catalog-products-' + storeId)
        .on(
          'postgres_changes',
          {
            event:  '*',           // INSERT, UPDATE, DELETE
            schema: 'public',
            table:  'products',
            filter: 'user_id=eq.' + storeId
          },
          function(payload) {
            _catalogRealtimeRevision += 1;
            var eventType = payload && payload.eventType;
            var row = payload && payload.new;
            var oldRow = payload && payload.old;
            var changedProduct = row ? catalogProductForCache(row) : null;
            var changedId = changedProduct && changedProduct.id
              ? String(changedProduct.id)
              : String((row && row.id) || (oldRow && oldRow.id) || '');

            if (changedId) {
              var foundIndex = allProducts.findIndex(function(p) {
                return String(p.id) === changedId;
              });

              if (eventType === 'DELETE' || (changedProduct && Number(changedProduct.qty) <= 0)) {
                if (foundIndex >= 0) allProducts.splice(foundIndex, 1);
              } else if (changedProduct) {
                if (foundIndex >= 0) allProducts[foundIndex] = changedProduct;
                else allProducts.push(changedProduct);
                allProducts.sort(function(a, b) {
                  return String(a.name || '').localeCompare(String(b.name || ''));
                });
              } else {
                fetchCatalogProductsByIds(client, storeId, [changedId]).then(function(result) {
                  if (result.error) return;
                  var product = result.data && result.data[0];
                  var idx = allProducts.findIndex(function(p) { return String(p.id) === changedId; });
                  if (product) {
                    var mapped = catalogProductForCache(product);
                    if (idx >= 0) allProducts[idx] = mapped;
                    else allProducts.push(mapped);
                  } else if (idx >= 0) {
                    allProducts.splice(idx, 1);
                  }
                  allProducts.sort(function(a, b) {
                    return String(a.name || '').localeCompare(String(b.name || ''));
                  });
                  renderCatalogProductState(storeName);
                  writeCatalogCache(_catalogCacheInput, storeId, profile, allProducts, null, _profileCheckedAt);
                });
                return;
              }

              renderCatalogProductState(storeName);
              writeCatalogCache(_catalogCacheInput, storeId, profile, allProducts, null, _profileCheckedAt);
            }
          }
        )
        .subscribe(function(status) {
          if (!IS_PROD) console.log('[Catalog] Realtime status:', status);
        });
    } catch(e) {
      console.warn('[Catalog] Realtime subscription failed:', e);
    }
  }

  // Global error boundary — catches unhandled promise rejections
  // (e.g. silent failures in the realtime subscription handler).
  // Logs in dev, fails silently in prod to avoid alarming customers.
  window.addEventListener('unhandledrejection', function (ev) {
    console.error('[Catalog] Unhandled rejection:', ev.reason);
    // Do not show a toast — customers should not see internal errors.
    // Vendor will see it in browser devtools if needed.
  });

  // Run when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initCatalog);
  } else {
    initCatalog();
  }

})();
