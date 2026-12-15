/* QuickShop boot and navigation recovery primitives.
 * Shared by the page loader, auth startup, the service worker, and Node tests.
 */
(function (root, factory) {
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.QSBootRecovery = api;

  if (root && root.document) {
    api.show = function (message, title) {
      var doc = root.document;
      var panel = doc.getElementById('qs-boot-recovery');
      if (!panel) {
        panel = doc.createElement('section');
        panel.id = 'qs-boot-recovery';
        panel.setAttribute('role', 'alert');
        panel.setAttribute('aria-live', 'assertive');
        panel.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:flex;align-items:center;justify-content:center;padding:24px;background:#09090b;color:#f5f5f5;font:16px/1.5 system-ui,sans-serif;text-align:center;';
        var inner = doc.createElement('div');
        inner.style.cssText = 'width:100%;max-width:420px;';
        var heading = doc.createElement('h1');
        heading.id = 'qs-boot-recovery-title';
        heading.textContent = title || 'QuickShop needs to reconnect';
        heading.style.cssText = 'font-size:22px;line-height:1.2;margin:0 0 12px;';
        var detail = doc.createElement('p');
        detail.id = 'qs-boot-recovery-message';
        detail.style.cssText = 'color:#c8c8cc;margin:0 0 22px;';
        var button = doc.createElement('button');
        button.type = 'button';
        button.textContent = 'Retry';
        button.style.cssText = 'min-height:46px;padding:0 24px;border:0;border-radius:8px;background:#f5f5f5;color:#111;font-weight:700;font-size:15px;';
        button.addEventListener('click', function () { root.location.reload(); });
        inner.appendChild(heading);
        inner.appendChild(detail);
        inner.appendChild(button);
        panel.appendChild(inner);
        doc.body.appendChild(panel);
      }
      var titleNode = doc.getElementById('qs-boot-recovery-title');
      if (titleNode) titleNode.textContent = title || 'QuickShop needs to reconnect';
      var detailNode = doc.getElementById('qs-boot-recovery-message');
      if (detailNode) detailNode.textContent = message || 'QuickShop could not finish loading. Check your connection and retry. Your locally saved data is not cleared.';
      doc.body.classList.add('qs-boot-recovery');
      return true;
    };
    api.hide = function () {
      var doc = root.document;
      doc.body.classList.remove('qs-boot-recovery');
      var panel = doc.getElementById('qs-boot-recovery');
      if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    };
    // This watchdog is independent of DOMContentLoaded: a stalled static
    // qs-init.js request must not be able to block the only recovery surface.
    root.setTimeout(function () {
      var body = root.document.body;
      if (!root.__QS_INIT_READY && body.classList.contains('qs-cat-early')) {
        api.show(
          'This storefront could not start loading. Check your connection and retry.',
          'Storefront could not start'
        );
      } else if (!root.__QS_INIT_READY && body.classList.contains('qs-startup-pending')) {
        api.show('QuickShop could not finish starting. Check your connection and retry. Your locally saved data is not cleared.');
      }
    }, 12000);
    // Catch an app script that loaded but failed before auth initialization.
    root.setTimeout(function () {
      if (!root.document.body.classList.contains('qs-cat-early') && root.document.body.classList.contains('qs-startup-pending')) {
        api.show('QuickShop is taking longer than expected to start. Retry when your connection is stable. Your locally saved data is not cleared.');
      }
    }, 20000);
  }
})(typeof window !== 'undefined' ? window : (typeof self !== 'undefined' ? self : null), function () {
  function settleWithin(promise, timeoutMs) {
    var timer;
    var settled = Promise.resolve(promise).then(
      function (value) { return { status: 'resolved', value: value }; },
      function (error) { return { status: 'rejected', error: error }; }
    );
    var timeout = new Promise(function (resolve) {
      timer = setTimeout(function () { resolve({ status: 'timeout' }); }, timeoutMs);
    });
    return Promise.race([settled, timeout]).then(function (result) {
      clearTimeout(timer);
      return result;
    });
  }

  function canUseOfflineSession(storage, isOnline) {
    if (isOnline !== false || !storage) return false;
    try {
      if (storage.getItem('qs_session_active') !== 'true') return false;
      var lastUserId = storage.getItem('qs_last_user_id');
      if (!lastUserId) return false;
      var cached = JSON.parse(storage.getItem('qs_user_cache') || 'null');
      return !!(cached && typeof cached.id === 'string' && cached.id === lastUserId);
    } catch (_) {
      return false;
    }
  }

  function watchScript(script, onFailure, timeoutMs, onLateLoad) {
    var settled = false;
    var timedOut = false;
    var timer = setTimeout(function () { fail('timeout'); }, timeoutMs || 15000);
    function cleanup(removeLoad) {
      clearTimeout(timer);
      if (script.removeEventListener) {
        if (removeLoad !== false) script.removeEventListener('load', onLoad);
        script.removeEventListener('error', onError);
      }
    }
    function fail(reason) {
      if (settled) return;
      settled = true;
      timedOut = reason === 'timeout';
      // Keep the load listener only when a timed-out script may still arrive.
      // Its late success can then clear the recovery surface instead of leaving
      // a stale Retry panel over an otherwise working page.
      cleanup(!(timedOut && typeof onLateLoad === 'function'));
      if (typeof onFailure === 'function') onFailure(reason);
    }
    function onLoad() {
      if (settled) {
        if (timedOut && typeof onLateLoad === 'function') {
          try { onLateLoad(); } catch (_) {}
        }
        cleanup(true);
        return;
      }
      settled = true;
      cleanup(true);
    }
    function onError() { fail('network error'); }
    script.addEventListener('load', onLoad, { once: true });
    script.addEventListener('error', onError, { once: true });
    return function cancel() { settled = true; cleanup(true); };
  }

  async function fetchNavigationResponse(request, options) {
    options = options || {};
    var fetcher = options.fetch || (typeof fetch === 'function' ? fetch : null);
    var cacheApi = options.caches || (typeof caches !== 'undefined' ? caches : null);
    var Controller = options.AbortController || (typeof AbortController !== 'undefined' ? AbortController : null);
    var ResponseType = options.Response || (typeof Response !== 'undefined' ? Response : null);
    var timeoutMs = Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
    var cacheName = options.cacheName;
    if (!fetcher || !cacheApi || !Controller || !ResponseType) {
      return new ResponseType('QuickShop navigation recovery is unavailable.', { status: 503 });
    }

    var controller = new Controller();
    var timer;
    async function cachedFallback() {
      try {
        var cached = await cacheApi.match(request);
        if (cached) return cached;

        // Never substitute the vendor landing page for a different route.
        // Root navigation may use index.html; marketplace routes may use only
        // the cached marketplace document.
        var pathname = '';
        try {
          var requestUrl = typeof request === 'string' ? request : request.url;
          pathname = new URL(requestUrl, 'https://quickshop.invalid').pathname;
        } catch (_) {}
        if (pathname === '/' || pathname === '/index.html') {
          return await cacheApi.match('/index.html');
        }
        if (pathname === '/search' || pathname === '/market' || pathname === '/search.html') {
          return await cacheApi.match('/search.html');
        }
        return null;
      } catch (_) {
        return null;
      }
    }

    // A timeout is safe only when a route-correct cached document is ready.
    // First-time visitors with no cached shell must be allowed to complete a
    // slow but working navigation request.
    var fallback = await cachedFallback();
    try {
      var networkRequest = Promise.resolve().then(function () {
        return fetcher(request, { signal: controller.signal });
      });
      var response;
      if (fallback) {
        var timeout = new Promise(function (_, reject) {
          timer = setTimeout(function () {
            controller.abort();
            reject(new Error('Navigation request timed out'));
          }, timeoutMs);
        });
        response = await Promise.race([networkRequest, timeout]);
      } else {
        response = await networkRequest;
      }

      if (response && response.ok) {
        try {
          var cache = await cacheApi.open(cacheName);
          cache.put(request, response.clone()).catch(function () {});
        } catch (_) {}
        return response;
      }
      if (response && response.status >= 500) return fallback || response;
      return response;
    } catch (_) {
      if (fallback) return fallback;
      return new ResponseType('QuickShop is temporarily unavailable. Check your connection and retry.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }
      });
    } finally {
      clearTimeout(timer);
    }
  }
  // Auth transitions are generation-scoped, not just user-ID-scoped. A late
  // callback from an earlier sign-in must not resume after sign-out and a
  // subsequent sign-in, even when the same user signs in again.
  function createAuthTransitionGate() {
    var sequence = 0;
    var activeUserId = null;
    return {
      begin: function (userId) {
        sequence += 1;
        activeUserId = userId == null ? null : String(userId);
        return sequence;
      },
      isCurrent: function (token, userId) {
        return token === sequence &&
          activeUserId !== null &&
          activeUserId === String(userId);
      },
      invalidate: function () {
        sequence += 1;
        activeUserId = null;
        return sequence;
      }
    };
  }

  return {
    createAuthTransitionGate: createAuthTransitionGate,
    settleWithin: settleWithin,
    canUseOfflineSession: canUseOfflineSession,
    watchScript: watchScript,
    fetchNavigationResponse: fetchNavigationResponse
  };
});
