(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.QSPublicStoreRoute = api;
})(typeof window !== 'undefined' ? window : null, function () {
  'use strict';

  var RESERVED = Object.freeze([
    'api', 'market', 'search', 'admin', 'r', 'store', 'login', 'signup',
    'account', 'settings', 'dashboard', 'referral', 'activate', 'auth',
    'terms', 'privacy', 'support', 'help', 'about', 'contact', 'pricing',
    'verify', 'reset', 'forgot-password'
  ]);

  var RESERVED_LOOKUP = Object.create(null);
  RESERVED.forEach(function (value) { RESERVED_LOOKUP[value] = true; });

  function parsePath(pathname) {
    if (typeof pathname !== 'string' || pathname.length > 512) return null;
    var segments = pathname.split('/').filter(Boolean);
    if (segments.length !== 1) return null;

    var slug;
    try { slug = decodeURIComponent(segments[0]); } catch (_) { return null; }
    if (slug.length < 1 || slug.length > 60) return null;
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(slug)) return null;
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) return null;
    if (RESERVED_LOOKUP[slug]) return null;
    return slug;
  }

  return Object.freeze({
    parsePath: parsePath,
    isReserved: function (value) {
      return typeof value === 'string' && !!RESERVED_LOOKUP[value];
    }
  });
});
