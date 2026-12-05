/* QuickShop Supabase CDN loader.
 * Try the pinned jsDelivr bundle first, then the same pinned bundle on unpkg.
 * Each attempt is bounded so the storefront can show a useful recovery state
 * instead of waiting indefinitely when one CDN is unavailable.
 */
(function () {
  'use strict';

  var sources = [
    'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.105.4',
    'https://unpkg.com/@supabase/supabase-js@2.105.4'
  ];
  var nextSource = 0;
  var finished = false;

  function finish(status) {
    if (finished) return;
    finished = true;
    window.__QS_SUPABASE_CDN_STATUS = status;
    if (status === 'failed') {
      console.error('[QS] Supabase could not be loaded from either approved CDN.');
    }
  }

  function loadNext() {
    if (window.supabase && typeof window.supabase.createClient === 'function') {
      finish('ready');
      return;
    }
    if (nextSource >= sources.length) {
      finish('failed');
      return;
    }

    var script = document.createElement('script');
    var settled = false;
    var timeoutId = setTimeout(function () {
      settle(false);
    }, 7000);

    function settle(loaded) {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);

      if (loaded && window.supabase && typeof window.supabase.createClient === 'function') {
        finish('ready');
        return;
      }

      if (script.parentNode && script.parentNode.removeChild) {
        script.parentNode.removeChild(script);
      }
      loadNext();
    }

    script.async = true;
    script.src = sources[nextSource++];
    script.onload = function () { settle(true); };
    script.onerror = function () { settle(false); };
    (document.head || document.documentElement).appendChild(script);
  }

  window.__QS_SUPABASE_CDN_STATUS = 'loading';
  loadNext();
})();
